import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { sign, verify } from "./lib/hmac";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function setup() {
  const t = convexTest(schema, modules);
  const alice = t.withIdentity({ subject: "alice", name: "Alice Martin", email: "alice@example.com" });
  const bob = t.withIdentity({ subject: "bob", name: "Bob Diallo", email: "bob@example.com" });
  const carol = t.withIdentity({ subject: "carol", name: "Carol Kone", email: "carol@example.com" });
  const admin = t.withIdentity({ subject: "admin", name: "Ada Admin", email: "admin@example.com" });
  for (const u of [alice, bob, carol, admin]) await u.mutation(api.users.ensureUser, {});
  await t.mutation(internal.users.setRole, { email: "admin@example.com", role: "admin" });
  const drill = await alice.mutation(api.tools.create, {
    name: "Cordless drill",
    category: "power_tools",
    condition: "good",
    description: "18V, two batteries",
  });
  return { t, alice, bob, carol, admin, drill };
}

describe("roles and access control (enforced in Convex functions)", () => {
  test("new users always start with the user role", async () => {
    const { bob } = await setup();
    expect(await bob.query(api.users.me, {})).toMatchObject({ role: "user", trustedLender: false });
  });

  test("public list exposes name and category only", async () => {
    const { t } = await setup();
    const tools = await t.query(api.tools.listPublic, {});
    expect(tools).toHaveLength(1);
    expect(Object.keys(tools[0]).sort()).toEqual(["_id", "category", "name"]);
  });

  test("signed-out callers cannot read the full catalogue", async () => {
    const { t } = await setup();
    await expect(t.query(api.tools.list, {})).rejects.toThrow(/Sign in/);
  });

  test("users can only edit and delete their own listings", async () => {
    const { bob, drill } = await setup();
    await expect(
      bob.mutation(api.tools.update, { toolId: drill, name: "Mine now", category: "garden", condition: "worn", description: "" }),
    ).rejects.toThrow(/own listings/);
    await expect(bob.mutation(api.tools.remove, { toolId: drill })).rejects.toThrow(/own listings/);
  });

  test("admins can remove any listing; open requests are cancelled", async () => {
    const { t, bob, admin, drill } = await setup();
    const loanId = await bob.mutation(api.loans.request, { toolId: drill, startDate: day(1), endDate: day(3) });
    await admin.mutation(api.tools.remove, { toolId: drill });
    const loan = await t.run((ctx) => ctx.db.get(loanId));
    expect(loan?.status).toBe("cancelled");
  });

  test("only admins can see all loans and mark trusted lenders", async () => {
    const { t, alice, bob, admin } = await setup();
    await expect(bob.query(api.loans.all, {})).rejects.toThrow(/Admins only/);
    const aliceId = await t.run(async (ctx) => (await ctx.db.query("users").collect()).find((u) => u.name === "Alice Martin")!._id);
    await expect(bob.mutation(api.users.setTrustedLender, { userId: aliceId, trusted: true })).rejects.toThrow(/Admins only/);
    await admin.mutation(api.users.setTrustedLender, { userId: aliceId, trusted: true });
    expect(await alice.query(api.users.me, {})).toMatchObject({ trustedLender: true });
  });
});

describe("borrowing flow", () => {
  test("cannot borrow your own tool or use past dates", async () => {
    const { alice, bob, drill } = await setup();
    await expect(alice.mutation(api.loans.request, { toolId: drill, startDate: day(1), endDate: day(2) })).rejects.toThrow(/own tool/);
    await expect(bob.mutation(api.loans.request, { toolId: drill, startDate: day(-1), endDate: day(2) })).rejects.toThrow(/past/);
    await expect(bob.mutation(api.loans.request, { toolId: drill, startDate: day(3), endDate: day(1) })).rejects.toThrow(/on or after/);
  });

  test("only the lender can approve, and approval declines overlapping requests", async () => {
    const { t, alice, bob, carol, drill } = await setup();
    const bobLoan = await bob.mutation(api.loans.request, { toolId: drill, startDate: day(1), endDate: day(3) });
    const carolLoan = await carol.mutation(api.loans.request, { toolId: drill, startDate: day(2), endDate: day(4) });

    await expect(bob.mutation(api.loans.decide, { loanId: bobLoan, decision: "approve" })).rejects.toThrow(/Only the lender/);
    await expect(carol.mutation(api.loans.decide, { loanId: bobLoan, decision: "approve" })).rejects.toThrow(/Only the lender/);

    await alice.mutation(api.loans.decide, { loanId: bobLoan, decision: "approve" });
    const statuses = await t.run(async (ctx) => [(await ctx.db.get(bobLoan))?.status, (await ctx.db.get(carolLoan))?.status]);
    expect(statuses).toEqual(["approved", "declined"]);

    await expect(carol.mutation(api.loans.request, { toolId: drill, startDate: day(3), endDate: day(5) })).rejects.toThrow(/already lent/);
  });

  test("only the borrower cancels, only the lender marks returned", async () => {
    const { alice, bob, carol, drill } = await setup();
    const loanId = await bob.mutation(api.loans.request, { toolId: drill, startDate: day(1), endDate: day(2) });
    await expect(carol.mutation(api.loans.cancel, { loanId })).rejects.toThrow(/Only the borrower/);
    await alice.mutation(api.loans.decide, { loanId, decision: "approve" });
    await expect(bob.mutation(api.loans.markReturned, { loanId })).rejects.toThrow(/Only the lender/);
    await alice.mutation(api.loans.markReturned, { loanId });
    const [mine] = await bob.query(api.loans.myRequests, {});
    expect(mine.status).toBe("returned");
  });
});

describe("n8n integration", () => {
  const N8N_SECRET = "test-n8n-to-convex-secret";
  const WEBHOOK_SECRET = "test-convex-to-n8n-secret";

  beforeEach(() => {
    process.env.LENDLOOP_N8N_SECRET = N8N_SECRET;
  });
  afterEach(() => {
    delete process.env.LENDLOOP_N8N_SECRET;
    delete process.env.N8N_REQUEST_WEBHOOK_URL;
    delete process.env.LENDLOOP_WEBHOOK_SECRET;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function overdueLoan() {
    const ctx = await setup();
    const loanId = await ctx.t.run(async (db) => {
      const tool = (await db.db.get(ctx.drill))!;
      const bob = (await db.db.query("users").collect()).find((u) => u.name === "Bob Diallo")!;
      return await db.db.insert("loans", {
        toolId: tool._id,
        lenderId: tool.ownerId,
        borrowerId: bob._id,
        startDate: day(-5),
        endDate: day(-2),
        status: "approved",
        createdAt: Date.now(),
      });
    });
    return { ...ctx, loanId };
  }

  test("overdue endpoint rejects missing and forged signatures", async () => {
    const { t } = await overdueLoan();
    expect((await t.fetch("/automation/overdue-loans")).status).toBe(401);
    const forged = await sign("wrong-secret", "GET", "/automation/overdue-loans", "");
    expect((await t.fetch("/automation/overdue-loans", { headers: forged })).status).toBe(401);
  });

  test("overdue endpoint returns only what a reminder needs", async () => {
    const { t, loanId } = await overdueLoan();
    const headers = await sign(N8N_SECRET, "GET", "/automation/overdue-loans", "");
    const response = await t.fetch("/automation/overdue-loans", { headers });
    expect(response.status).toBe(200);
    const { loans } = await response.json();
    expect(loans).toEqual([
      {
        loanId,
        toolName: "Cordless drill",
        dueDate: day(-2),
        daysOverdue: 2,
        borrower: { name: "Bob Diallo", email: "bob@example.com" },
        idempotencyKey: `overdue:${loanId}:${day(0)}`,
      },
    ]);
  });

  test("reminder write-back is idempotent across retries", async () => {
    const { t, loanId } = await overdueLoan();
    const post = async () => {
      const body = JSON.stringify({ loanId, reminderDate: day(0), status: "sent" });
      const headers = await sign(N8N_SECRET, "POST", "/automation/reminders", body);
      return await (await t.fetch("/automation/reminders", { method: "POST", body, headers })).json();
    };
    expect(await post()).toEqual({ ok: true, duplicate: false });
    expect(await post()).toEqual({ ok: true, duplicate: true });
    const events = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(events.filter((e) => e.kind === "overdue_reminder")).toHaveLength(1);
  });

  test("a signature for one endpoint cannot be replayed on another", async () => {
    const { t, loanId } = await overdueLoan();
    const body = JSON.stringify({ loanId, reminderDate: day(0), status: "sent" });
    const headers = await sign(N8N_SECRET, "POST", "/automation/overdue-loans", body);
    expect((await t.fetch("/automation/reminders", { method: "POST", body, headers })).status).toBe(401);
  });

  test("request notifications are signed, minimal, and retried until they fail visibly", async () => {
    vi.useFakeTimers();
    process.env.N8N_REQUEST_WEBHOOK_URL = "https://n8n.example.com/webhook/lendloop-requests";
    process.env.LENDLOOP_WEBHOOK_SECRET = WEBHOOK_SECRET;
    const calls: { headers: Headers; body: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        calls.push({ headers: new Headers(init.headers), body: String(init.body) });
        return new Response("down", { status: 503 });
      }),
    );

    const { t, bob, drill } = await setup();
    const loanId: Id<"loans"> = await bob.mutation(api.loans.request, { toolId: drill, startDate: day(1), endDate: day(2) });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(calls).toHaveLength(5);
    const first = calls[0];
    const payload = JSON.parse(first.body);
    expect(payload).toMatchObject({ event: "requested", toolName: "Cordless drill", recipient: { name: "Alice Martin", email: "alice@example.com" } });
    expect(JSON.stringify(payload)).not.toContain("bob@example.com");
    const check = await verify(
      WEBHOOK_SECRET,
      "POST",
      "/webhook/lendloop-requests",
      first.body,
      first.headers.get("X-LendLoop-Timestamp"),
      first.headers.get("X-LendLoop-Signature"),
      Number(first.headers.get("X-LendLoop-Timestamp")) * 1000, // fake timers moved the clock
    );
    expect(check).toEqual({ ok: true });

    const events = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ loanId, status: "failed", attempts: 5 });
  });

  test("a successful delivery is recorded once and not re-sent", async () => {
    vi.useFakeTimers();
    process.env.N8N_REQUEST_WEBHOOK_URL = "https://n8n.example.com/webhook/lendloop-requests";
    process.env.LENDLOOP_WEBHOOK_SECRET = WEBHOOK_SECRET;
    const fetchMock = vi.fn(async () => new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const { t, bob, drill } = await setup();
    const loanId = await bob.mutation(api.loans.request, { toolId: drill, startDate: day(1), endDate: day(2) });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await t.action(internal.notifications.deliverRequestNotification, { loanId, event: "requested", attempt: 1 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [{ latestAutomation }] = await bob.query(api.loans.myRequests, {});
    expect(latestAutomation).toMatchObject({ kind: "request_notification", status: "sent" });
  });
});
