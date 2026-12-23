import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { isValidDate, todayUTC } from "./lib/dates";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verify } from "./lib/hmac";

const http = httpRouter();

const json = (status: number, data: unknown) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

async function authenticate(request: Request, body: string) {
  const path = new URL(request.url).pathname;
  return await verify(
    process.env.LENDLOOP_N8N_SECRET,
    request.method,
    path,
    body,
    request.headers.get(TIMESTAMP_HEADER),
    request.headers.get(SIGNATURE_HEADER),
  );
}

/** n8n -> Convex: list overdue loans. Signed with LENDLOOP_N8N_SECRET (GET signs an empty body). */
http.route({
  path: "/automation/overdue-loans",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const auth = await authenticate(request, "");
    if (!auth.ok) return json(401, { error: auth.reason });
    const loans = await ctx.runQuery(internal.automation.overdueLoans, { today: todayUTC() });
    return json(200, { date: todayUTC(), loans });
  }),
});

/** n8n -> Convex: record that a reminder was sent (or failed). Idempotent per loan per day. */
http.route({
  path: "/automation/reminders",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const body = await request.text();
    if (body.length > 10_000) return json(413, { error: "payload_too_large" });
    const auth = await authenticate(request, body);
    if (!auth.ok) return json(401, { error: auth.reason });

    let input: { loanId?: unknown; reminderDate?: unknown; status?: unknown; detail?: unknown };
    try {
      input = JSON.parse(body);
    } catch {
      return json(400, { error: "invalid_json" });
    }
    const { loanId, reminderDate, status, detail } = input;
    if (
      typeof loanId !== "string" ||
      typeof reminderDate !== "string" ||
      !isValidDate(reminderDate) ||
      (status !== "sent" && status !== "failed") ||
      (detail !== undefined && typeof detail !== "string")
    ) {
      return json(400, { error: "invalid_input" });
    }
    const result = await ctx.runMutation(internal.automation.recordReminder, {
      loanId,
      reminderDate,
      status,
      detail: detail as string | undefined,
    });
    return json(result.ok ? 200 : 422, result);
  }),
});

export default http;
