// Runs the n8n Code nodes from the exported workflows in plain Node with stubbed n8n globals,
// and checks that their HMAC signing/verification interoperates with convex/lib/hmac.ts.
// Usage: npm run test:n8n
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { sign, verify } from "../convex/lib/hmac.ts";

const require = createRequire(import.meta.url);
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const dir = new URL("../n8n/workflows/", import.meta.url);
const workflows = Object.fromEntries(readdirSync(dir).map((f) => [f, JSON.parse(readFileSync(new URL(f, dir), "utf8"))]));

// 1. Structure: every connection points at an existing node; error workflow is wired.
for (const [file, wf] of Object.entries(workflows)) {
  const names = new Set(wf.nodes.map((n) => n.name));
  for (const [src, { main }] of Object.entries(wf.connections)) {
    assert(names.has(src), `${file}: unknown source ${src}`);
    for (const out of main) for (const c of out) assert(names.has(c.node), `${file}: unknown target ${c.node}`);
  }
  if (!file.startsWith("03")) assert.equal(wf.settings.errorWorkflow, workflows["03-error-workflow.json"].id);
  assert(!/[A-Za-z0-9]{32,}/.test(JSON.stringify(wf.nodes.map((n) => n.parameters))), `${file}: looks like an embedded secret`);
}

const codeOf = (file, node) => workflows[file].nodes.find((n) => n.name === node).parameters.jsCode;
const staticData = {};
async function run(file, node, { json = {}, env = {}, binary } = {}) {
  const ctx = { helpers: { getBinaryDataBuffer: async () => Buffer.from(binary ?? "") } };
  const $input = { first: () => ({ json }), all: () => (Array.isArray(json) ? json.map((j) => ({ json: j })) : [{ json }]) };
  return await new AsyncFunction("require", "$env", "$input", "$json", "$getWorkflowStaticData", codeOf(file, node)).call(
    ctx, require, env, $input, json, () => staticData,
  );
}

const WEBHOOK_SECRET = "convex-to-n8n-test-secret";
const N8N_SECRET = "n8n-to-convex-test-secret";
const R = "01-request-notification.json";
const O = "02-overdue-reminders.json";

// 2. Convex -> n8n: a body signed by Convex verifies in n8n; tampering and replays are caught.
const payload = {
  eventId: "request:abc:requested", event: "requested", loanId: "abc", toolName: "Cordless drill",
  startDate: "2027-01-04", endDate: "2027-01-06", recipient: { name: "Alice Martin", email: "alice@example.com" }, counterpartFirstName: "Bob",
};
const body = JSON.stringify(payload);
const headers = await sign(WEBHOOK_SECRET, "POST", "/webhook/lendloop-requests", body);
const lower = Object.fromEntries(Object.entries({ ...headers, "X-LendLoop-Event-Id": payload.eventId }).map(([k, v]) => [k.toLowerCase(), v]));
const env1 = { LENDLOOP_WEBHOOK_SECRET: WEBHOOK_SECRET };

let [out] = await run(R, "Verify signature", { json: { headers: lower }, env: env1, binary: body });
assert.deepEqual(out.json.valid, true);
assert.equal(out.json.duplicate, false);
[out] = await run(R, "Verify signature", { json: { headers: lower }, env: env1, binary: body.replace("Cordless", "Stolen") });
assert.equal(out.json.reason, "bad_signature");
[out] = await run(R, "Verify signature", { json: { headers: { ...lower, "x-lendloop-signature": undefined } }, env: env1, binary: body });
assert.equal(out.json.reason, "missing_signature");

const [built] = await run(R, "Build notification", { json: { eventId: payload.eventId, payload } });
assert.match(built.json.text, /Bob would like to borrow your Cordless drill/);
assert.equal(built.json.to, "alice@example.com");
await run(R, "Send notification (mock)", { json: built.json });
await run(R, "Mark delivered", { json: { eventId: payload.eventId } });
[out] = await run(R, "Verify signature", { json: { headers: lower }, env: env1, binary: body });
assert.equal(out.json.duplicate, true, "a retried event must be recognised as already delivered");

// 3. n8n -> Convex: requests signed in n8n verify with the Convex verifier.
const env2 = { LENDLOOP_N8N_SECRET: N8N_SECRET, LENDLOOP_CONVEX_SITE_URL: "https://demo-123.convex.site/" };
const [get] = await run(O, "Sign request", { env: env2 });
assert.equal(get.json.url, "https://demo-123.convex.site/automation/overdue-loans");
assert.deepEqual(
  await verify(N8N_SECRET, "GET", "/automation/overdue-loans", "", get.json.headers["X-LendLoop-Timestamp"], get.json.headers["X-LendLoop-Signature"]),
  { ok: true },
);

const items = await run(O, "One item per loan", {
  json: { date: "2027-01-10", loans: [{ loanId: "l1", toolName: "Ladder", dueDate: "2027-01-08", daysOverdue: 2, borrower: { name: "Bob Diallo", email: null } }] },
});
assert.equal(items.length, 1);
const reminder = await run(O, "Send reminder (mock)", { json: items[0].json });
assert.deepEqual(reminder.json, { loanId: "l1", reminderDate: "2027-01-10", status: "sent" });
const write = await run(O, "Sign write-back", { json: reminder.json, env: env2 });
assert.deepEqual(
  await verify(N8N_SECRET, "POST", "/automation/reminders", write.json.body, write.json.headers["X-LendLoop-Timestamp"], write.json.headers["X-LendLoop-Signature"]),
  { ok: true },
);
await assert.rejects(run(O, "Check write-backs", { json: [{ ok: true }, { ok: false, error: "unknown_loan" }] }), /rejected/);
assert.equal((await run(O, "One item per loan", { json: { date: "2027-01-10", loans: [] } })).length, 0);

console.log("n8n workflow checks passed (structure, Code nodes, HMAC interop both directions)");
