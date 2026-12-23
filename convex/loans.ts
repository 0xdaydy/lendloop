import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { forbidden, requireAdmin, requireViewer } from "./lib/auth";
import { assertLoanRange, rangesOverlap, todayUTC } from "./lib/dates";
import { scheduleNotification } from "./notifications";

async function loadLoan(ctx: QueryCtx | MutationCtx, loanId: Id<"loans">) {
  const loan = await ctx.db.get(loanId);
  if (!loan) throw new ConvexError({ code: "NOT_FOUND", message: "Request not found." });
  return loan;
}

async function approvedOverlaps(
  ctx: QueryCtx | MutationCtx,
  toolId: Id<"tools">,
  startDate: string,
  endDate: string,
  ignore?: Id<"loans">,
) {
  const loans = await ctx.db.query("loans").withIndex("by_tool", (q) => q.eq("toolId", toolId)).collect();
  return loans.some(
    (l) => l._id !== ignore && l.status === "approved" && rangesOverlap(l.startDate, l.endDate, startDate, endDate),
  );
}

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const viewer = await requireViewer(ctx);
    assertLoanRange(startDate, endDate);
    const tool = await ctx.db.get(toolId);
    if (!tool) throw new ConvexError({ code: "NOT_FOUND", message: "Tool not found." });
    if (tool.ownerId === viewer._id) forbidden("You cannot borrow your own tool.");
    if (await approvedOverlaps(ctx, toolId, startDate, endDate)) {
      throw new ConvexError({ code: "CONFLICT", message: "The tool is already lent out on those dates." });
    }
    const mine = await ctx.db.query("loans").withIndex("by_borrower", (q) => q.eq("borrowerId", viewer._id)).collect();
    if (mine.some((l) => l.toolId === toolId && l.status === "pending" && rangesOverlap(l.startDate, l.endDate, startDate, endDate))) {
      throw new ConvexError({ code: "CONFLICT", message: "You already have a pending request for these dates." });
    }
    const loanId = await ctx.db.insert("loans", {
      toolId,
      lenderId: tool.ownerId,
      borrowerId: viewer._id,
      startDate,
      endDate,
      status: "pending",
      createdAt: Date.now(),
    });
    await scheduleNotification(ctx, loanId, "requested");
    return loanId;
  },
});

/** Only the tool's owner can approve or decline a request on it. */
export const decide = mutation({
  args: { loanId: v.id("loans"), decision: v.union(v.literal("approve"), v.literal("decline")) },
  handler: async (ctx, { loanId, decision }) => {
    const viewer = await requireViewer(ctx);
    const loan = await loadLoan(ctx, loanId);
    if (loan.lenderId !== viewer._id) forbidden("Only the lender can decide on this request.");
    if (loan.status !== "pending") {
      throw new ConvexError({ code: "CONFLICT", message: `This request is already ${loan.status}.` });
    }
    const now = Date.now();
    if (decision === "decline") {
      await ctx.db.patch(loanId, { status: "declined", decidedAt: now });
      await scheduleNotification(ctx, loanId, "declined");
      return;
    }
    if (loan.endDate < todayUTC(now)) {
      throw new ConvexError({ code: "INVALID", message: "These dates have already passed." });
    }
    if (await approvedOverlaps(ctx, loan.toolId, loan.startDate, loan.endDate, loanId)) {
      throw new ConvexError({ code: "CONFLICT", message: "You already approved another loan on these dates." });
    }
    await ctx.db.patch(loanId, { status: "approved", decidedAt: now });
    await scheduleNotification(ctx, loanId, "approved");

    // Other pending requests for the same dates can no longer be honoured: decline them.
    const others = await ctx.db.query("loans").withIndex("by_tool", (q) => q.eq("toolId", loan.toolId)).collect();
    for (const other of others) {
      if (other._id !== loanId && other.status === "pending" && rangesOverlap(other.startDate, other.endDate, loan.startDate, loan.endDate)) {
        await ctx.db.patch(other._id, { status: "declined", decidedAt: now });
        await scheduleNotification(ctx, other._id, "declined");
      }
    }
  },
});

/** Borrowers can withdraw their own pending request. */
export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const viewer = await requireViewer(ctx);
    const loan = await loadLoan(ctx, loanId);
    if (loan.borrowerId !== viewer._id) forbidden("Only the borrower can cancel this request.");
    if (loan.status !== "pending") {
      throw new ConvexError({ code: "CONFLICT", message: "Only pending requests can be cancelled." });
    }
    await ctx.db.patch(loanId, { status: "cancelled", decidedAt: Date.now() });
    await scheduleNotification(ctx, loanId, "cancelled");
  },
});

/** The lender confirms the tool came back. */
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const viewer = await requireViewer(ctx);
    const loan = await loadLoan(ctx, loanId);
    if (loan.lenderId !== viewer._id) forbidden("Only the lender can mark a loan as returned.");
    if (loan.status !== "approved") {
      throw new ConvexError({ code: "CONFLICT", message: "Only an active loan can be marked as returned." });
    }
    await ctx.db.patch(loanId, { status: "returned", returnedAt: Date.now() });
    await scheduleNotification(ctx, loanId, "returned");
  },
});

async function present(ctx: QueryCtx, loan: Doc<"loans">, viewerId: Id<"users"> | null) {
  const [tool, lender, borrower, events] = await Promise.all([
    ctx.db.get(loan.toolId),
    ctx.db.get(loan.lenderId),
    ctx.db.get(loan.borrowerId),
    ctx.db.query("automationEvents").withIndex("by_loan", (q) => q.eq("loanId", loan._id)).collect(),
  ]);
  const latest = events.sort((a, b) => b.createdAt - a.createdAt)[0];
  return {
    _id: loan._id,
    status: loan.status,
    startDate: loan.startDate,
    endDate: loan.endDate,
    createdAt: loan.createdAt,
    overdue: loan.status === "approved" && loan.endDate < todayUTC(),
    toolName: tool?.name ?? "Removed tool",
    lenderName: lender?.name ?? "Unknown",
    lenderId: loan.lenderId,
    lenderTrusted: lender?.trustedLender ?? false,
    borrowerName: borrower?.name ?? "Unknown",
    isLender: viewerId === loan.lenderId,
    isBorrower: viewerId === loan.borrowerId,
    latestAutomation: latest
      ? { kind: latest.kind, status: latest.status, at: latest.createdAt, detail: latest.detail ?? null }
      : null,
  };
}

export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const viewer = await requireViewer(ctx);
    const loans = await ctx.db.query("loans").withIndex("by_borrower", (q) => q.eq("borrowerId", viewer._id)).order("desc").collect();
    return await Promise.all(loans.map((l) => present(ctx, l, viewer._id)));
  },
});

export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const viewer = await requireViewer(ctx);
    const loans = await ctx.db.query("loans").withIndex("by_lender", (q) => q.eq("lenderId", viewer._id)).order("desc").collect();
    return await Promise.all(loans.map((l) => present(ctx, l, viewer._id)));
  },
});

/** Admin only: every loan in the neighborhood. */
export const all = query({
  args: {},
  handler: async (ctx) => {
    const admin = await requireAdmin(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(500);
    return await Promise.all(loans.map((l) => present(ctx, l, admin._id)));
  },
});
