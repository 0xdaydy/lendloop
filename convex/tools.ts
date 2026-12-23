import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { forbidden, requireViewer } from "./lib/auth";
import { todayUTC } from "./lib/dates";
import { cleanText } from "./lib/validation";
import { categoryValidator, conditionValidator } from "./schema";
import { scheduleNotification } from "./notifications";

export type Availability =
  | { state: "available" }
  | { state: "on_loan"; until: string }
  | { state: "overdue"; since: string };

/** A tool is unavailable while an approved, unreturned loan covers today (or is overdue). */
async function availabilityOf(ctx: QueryCtx, toolId: Id<"tools">, today: string): Promise<Availability> {
  const loans = await ctx.db
    .query("loans")
    .withIndex("by_tool", (q) => q.eq("toolId", toolId))
    .filter((q) => q.eq(q.field("status"), "approved"))
    .collect();
  for (const loan of loans) {
    if (loan.endDate < today) return { state: "overdue", since: loan.endDate };
    if (loan.startDate <= today) return { state: "on_loan", until: loan.endDate };
  }
  return { state: "available" };
}

/**
 * Public, unauthenticated: available tools with name and category ONLY.
 * No owner, description, condition or loan data leaves the server here.
 */
export const listPublic = query({
  args: {},
  handler: async (ctx) => {
    const today = todayUTC();
    const tools = await ctx.db.query("tools").order("desc").take(200);
    const result: { _id: Id<"tools">; name: string; category: Doc<"tools">["category"] }[] = [];
    for (const tool of tools) {
      const availability = await availabilityOf(ctx, tool._id, today);
      if (availability.state === "available") {
        result.push({ _id: tool._id, name: tool.name, category: tool.category });
      }
    }
    return result;
  },
});

/** Signed-in users: every tool with its availability, optionally filtered by category. */
export const list = query({
  args: { category: v.optional(categoryValidator) },
  handler: async (ctx, { category }) => {
    const viewer = await requireViewer(ctx);
    const today = todayUTC();
    const tools = category
      ? await ctx.db.query("tools").withIndex("by_category", (q) => q.eq("category", category)).collect()
      : await ctx.db.query("tools").order("desc").take(500);
    return await Promise.all(
      tools.map(async (tool) => {
        const owner = await ctx.db.get(tool.ownerId);
        return {
          _id: tool._id,
          name: tool.name,
          category: tool.category,
          condition: tool.condition,
          description: tool.description,
          // First name only: borrowers need to know who lends, not their contact details.
          ownerName: owner?.name.split(" ")[0] ?? "Neighbor",
          ownerTrusted: owner?.trustedLender ?? false,
          isMine: tool.ownerId === viewer._id,
          availability: await availabilityOf(ctx, tool._id, today),
        };
      }),
    );
  },
});

export const mine = query({
  args: {},
  handler: async (ctx) => {
    const viewer = await requireViewer(ctx);
    const today = todayUTC();
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", viewer._id))
      .collect();
    return await Promise.all(
      tools.map(async (tool) => ({ ...tool, availability: await availabilityOf(ctx, tool._id, today) })),
    );
  },
});

const toolFields = {
  name: v.string(),
  category: categoryValidator,
  condition: conditionValidator,
  description: v.string(),
};

export const create = mutation({
  args: toolFields,
  handler: async (ctx, args) => {
    const viewer = await requireViewer(ctx);
    return await ctx.db.insert("tools", {
      ownerId: viewer._id,
      name: cleanText(args.name, "Name", 2, 80),
      category: args.category,
      condition: args.condition,
      description: cleanText(args.description, "Description", 0, 500),
      createdAt: Date.now(),
    });
  },
});

export const update = mutation({
  args: { toolId: v.id("tools"), ...toolFields },
  handler: async (ctx, { toolId, ...args }) => {
    const viewer = await requireViewer(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool) throw new ConvexError({ code: "NOT_FOUND", message: "Tool not found." });
    // Admins can remove any listing, but only owners can edit one.
    if (tool.ownerId !== viewer._id) forbidden("You can only edit your own listings.");
    await ctx.db.patch(toolId, {
      name: cleanText(args.name, "Name", 2, 80),
      category: args.category,
      condition: args.condition,
      description: cleanText(args.description, "Description", 0, 500),
    });
  },
});

/** Owners delete their own listings; admins can remove any listing. Open requests are cancelled. */
export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const viewer = await requireViewer(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool) throw new ConvexError({ code: "NOT_FOUND", message: "Tool not found." });
    const isOwner = tool.ownerId === viewer._id;
    if (!isOwner && viewer.role !== "admin") forbidden("You can only delete your own listings.");

    const loans = await ctx.db.query("loans").withIndex("by_tool", (q) => q.eq("toolId", toolId)).collect();
    if (isOwner && viewer.role !== "admin" && loans.some((l) => l.status === "approved")) {
      throw new ConvexError({
        code: "CONFLICT",
        message: "Mark the current loan as returned before deleting this listing.",
      });
    }
    for (const loan of loans) {
      if (loan.status === "pending") {
        await ctx.db.patch(loan._id, { status: "cancelled", decidedAt: Date.now() });
        await scheduleNotification(ctx, loan._id, "cancelled");
      }
    }
    // Loans keep their history (tool name is resolved as "Removed tool" in the UI).
    await ctx.db.delete(toolId);
  },
});
