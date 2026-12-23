import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { daysBetween, isValidDate, todayUTC } from "./lib/dates";

/** Overdue loans for the daily n8n reminder workflow: only what a reminder needs. */
export const overdueLoans = internalQuery({
  args: { today: v.string() },
  handler: async (ctx, { today }) => {
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", today))
      .take(500);
    return await Promise.all(
      loans.map(async (loan) => {
        const [tool, borrower] = await Promise.all([ctx.db.get(loan.toolId), ctx.db.get(loan.borrowerId)]);
        return {
          loanId: loan._id,
          toolName: tool?.name ?? "Removed tool",
          dueDate: loan.endDate,
          daysOverdue: daysBetween(loan.endDate, today),
          borrower: { name: borrower?.name ?? "Neighbor", email: borrower?.email ?? null },
          // n8n sends this back so a retried write-back can never create a second record.
          idempotencyKey: `overdue:${loan._id}:${today}`,
        };
      }),
    );
  },
});

/** Idempotent write-back from n8n: one reminder record per loan per day, however many retries. */
export const recordReminder = internalMutation({
  args: {
    loanId: v.string(),
    reminderDate: v.string(),
    status: v.union(v.literal("sent"), v.literal("failed")),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, { loanId, reminderDate, status, detail }) => {
    const id = ctx.db.normalizeId("loans", loanId);
    if (!id || !isValidDate(reminderDate) || reminderDate > todayUTC()) {
      return { ok: false as const, error: "invalid_input" };
    }
    const loan = await ctx.db.get(id);
    if (!loan) return { ok: false as const, error: "unknown_loan" };

    const idempotencyKey = `overdue:${id}:${reminderDate}`;
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", idempotencyKey))
      .unique();
    if (existing) {
      // A later "sent" can replace an earlier "failed"; anything else is a duplicate retry.
      if (existing.status === "failed" && status === "sent") {
        await ctx.db.patch(existing._id, { status, attempts: existing.attempts + 1, detail, createdAt: Date.now() });
        return { ok: true as const, duplicate: false };
      }
      return { ok: true as const, duplicate: true };
    }
    await ctx.db.insert("automationEvents", {
      loanId: id,
      kind: "overdue_reminder",
      status,
      idempotencyKey,
      attempts: 1,
      detail: detail?.slice(0, 200),
      createdAt: Date.now(),
    });
    return { ok: true as const, duplicate: false };
  },
});
