import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, sign } from "./lib/hmac";
import { automationKindValidator, automationStatusValidator } from "./schema";

export const loanEventValidator = v.union(
  v.literal("requested"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
  v.literal("returned"),
);
export type LoanEvent = "requested" | "approved" | "declined" | "cancelled" | "returned";

export const MAX_ATTEMPTS = 5;
const BASE_BACKOFF_MS = 30_000;

/** Called inside the same mutation that changes the loan, so the notification is scheduled atomically with the change. */
export async function scheduleNotification(ctx: MutationCtx, loanId: Id<"loans">, event: LoanEvent) {
  await ctx.scheduler.runAfter(0, internal.notifications.deliverRequestNotification, {
    loanId,
    event,
    attempt: 1,
  });
}

export function notificationKey(loanId: Id<"loans">, event: LoanEvent) {
  return `request:${loanId}:${event}`;
}

/**
 * Builds the smallest payload n8n needs to notify one person: who to tell and what changed.
 * No other user's contact details, no descriptions, no internal ids beyond the loan id.
 */
export const payloadFor = internalQuery({
  args: { loanId: v.id("loans"), event: loanEventValidator },
  handler: async (ctx, { loanId, event }) => {
    const loan = await ctx.db.get(loanId);
    if (!loan) return null;
    const [tool, lender, borrower] = await Promise.all([
      ctx.db.get(loan.toolId),
      ctx.db.get(loan.lenderId),
      ctx.db.get(loan.borrowerId),
    ]);
    // Requests and cancellations go to the lender; decisions and returns go to the borrower.
    const recipient = event === "requested" || event === "cancelled" ? lender : borrower;
    const counterpart = recipient?._id === lender?._id ? borrower : lender;
    if (!recipient) return null;
    return {
      eventId: notificationKey(loanId, event),
      event,
      loanId,
      toolName: tool?.name ?? "Removed tool",
      startDate: loan.startDate,
      endDate: loan.endDate,
      recipient: { name: recipient.name, email: recipient.email ?? null },
      counterpartFirstName: counterpart?.name.split(" ")[0] ?? null,
    };
  },
});

export const findEvent = internalQuery({
  args: { idempotencyKey: v.string() },
  handler: async (ctx, { idempotencyKey }) =>
    await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", idempotencyKey))
      .unique(),
});

/** Upsert by idempotency key: retries update one record instead of creating duplicates. */
export const recordEvent = internalMutation({
  args: {
    loanId: v.id("loans"),
    kind: automationKindValidator,
    status: automationStatusValidator,
    idempotencyKey: v.string(),
    attempts: v.number(),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", args.idempotencyKey))
      .unique();
    if (existing) {
      if (existing.status === "sent") return { id: existing._id, duplicate: true };
      await ctx.db.patch(existing._id, {
        status: args.status,
        attempts: args.attempts,
        detail: args.detail,
        createdAt: Date.now(),
      });
      return { id: existing._id, duplicate: false };
    }
    const id = await ctx.db.insert("automationEvents", { ...args, createdAt: Date.now() });
    return { id, duplicate: false };
  },
});

/**
 * Delivers a signed webhook to n8n. Failures are retried with exponential backoff
 * (30s, 1m, 2m, 4m) and the final failure is recorded on the loan, so nothing fails silently.
 */
export const deliverRequestNotification = internalAction({
  args: { loanId: v.id("loans"), event: loanEventValidator, attempt: v.number() },
  handler: async (ctx, { loanId, event, attempt }) => {
    const key = notificationKey(loanId, event);
    const already = await ctx.runQuery(internal.notifications.findEvent, { idempotencyKey: key });
    if (already?.status === "sent") return;

    const payload = await ctx.runQuery(internal.notifications.payloadFor, { loanId, event });
    if (!payload) return;

    const url = process.env.N8N_REQUEST_WEBHOOK_URL;
    const secret = process.env.LENDLOOP_WEBHOOK_SECRET;
    if (!url || !secret) {
      await ctx.runMutation(internal.notifications.recordEvent, {
        loanId,
        kind: "request_notification",
        status: "skipped",
        idempotencyKey: key,
        attempts: attempt,
        detail: "n8n webhook not configured",
      });
      return;
    }

    const body = JSON.stringify(payload);
    let failure: string;
    try {
      const signature = await sign(secret, "POST", new URL(url).pathname, body);
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-LendLoop-Event-Id": key,
          [TIMESTAMP_HEADER]: signature[TIMESTAMP_HEADER],
          [SIGNATURE_HEADER]: signature[SIGNATURE_HEADER],
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) {
        await ctx.runMutation(internal.notifications.recordEvent, {
          loanId,
          kind: "request_notification",
          status: "sent",
          idempotencyKey: key,
          attempts: attempt,
        });
        return;
      }
      failure = `HTTP ${response.status}`;
    } catch (error) {
      failure = error instanceof Error ? error.name : "network error";
    }

    if (attempt < MAX_ATTEMPTS) {
      await ctx.scheduler.runAfter(BASE_BACKOFF_MS * 2 ** (attempt - 1), internal.notifications.deliverRequestNotification, {
        loanId,
        event,
        attempt: attempt + 1,
      });
    }
    await ctx.runMutation(internal.notifications.recordEvent, {
      loanId,
      kind: "request_notification",
      status: "failed",
      idempotencyKey: key,
      attempts: attempt,
      detail: attempt < MAX_ATTEMPTS ? `${failure}, retrying` : `${failure}, gave up after ${attempt} attempts`,
    });
  },
});
