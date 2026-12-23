"""Generates the n8n workflow exports in n8n/workflows/ (kept as code so they stay reviewable).
No secrets live here: every secret is read from n8n environment variables at run time."""
import json, uuid, pathlib

OUT = pathlib.Path(__file__).resolve().parent.parent / "n8n" / "workflows"
ERROR_WF_ID = "lendloopErrorWf1"

def nid(name):
    return str(uuid.uuid5(uuid.NAMESPACE_URL, "lendloop/" + name))

def code(name, js, pos, each=False):
    p = {"jsCode": js.strip() + "\n"}
    if each:
        p["mode"] = "runOnceForEachItem"
    return {"parameters": p, "id": nid(name), "name": name, "type": "n8n-nodes-base.code", "typeVersion": 2, "position": pos}

def connect(*pairs):
    c = {}
    for src, dst, out in pairs:
        c.setdefault(src, {"main": []})
        while len(c[src]["main"]) <= out:
            c[src]["main"].append([])
        c[src]["main"][out].append({"node": dst, "type": "main", "index": 0})
    return c

def workflow(wid, name, nodes, connections, error_workflow=True):
    settings = {"executionOrder": "v1", "saveManualExecutions": True}
    if error_workflow:
        settings["errorWorkflow"] = ERROR_WF_ID
    return {"id": wid, "name": name, "active": False, "nodes": nodes, "connections": connections, "settings": settings, "pinData": {}, "tags": []}

SIGN_HELPER = r"""
// HMAC-SHA256 over `${timestamp}.${METHOD}.${path}.${body}`, same scheme as convex/lib/hmac.ts.
const crypto = require('crypto');
function signRequest(secret, method, path, body) {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const digest = crypto.createHmac('sha256', secret).update(`${timestamp}.${method}.${path}.${body}`).digest('hex');
  return { 'X-LendLoop-Timestamp': timestamp, 'X-LendLoop-Signature': `v1=${digest}` };
}
"""

# ---------------------------------------------------------------- 1. Request notification
VERIFY = r"""
// Verifies the Convex -> n8n webhook signature on the RAW body before trusting anything in it.
const crypto = require('crypto');
const secret = $env.LENDLOOP_WEBHOOK_SECRET;
if (!secret) throw new Error('LENDLOOP_WEBHOOK_SECRET is not set');
const path = $env.LENDLOOP_WEBHOOK_PATH || '/webhook/lendloop-requests';
const MAX_SKEW_SECONDS = 300;

const item = $input.first();
const headers = item.json.headers || {};
const timestamp = headers['x-lendloop-timestamp'];
const signature = headers['x-lendloop-signature'] || '';
const eventId = headers['x-lendloop-event-id'] || '';
const raw = (await this.helpers.getBinaryDataBuffer(0, 'data')).toString('utf8');

const reject = (reason) => [{ json: { valid: false, reason } }];
if (!timestamp || !signature) return reject('missing_signature');
if (Math.abs(Date.now() / 1000 - Number(timestamp)) > MAX_SKEW_SECONDS) return reject('stale_timestamp');

const expected = 'v1=' + crypto.createHmac('sha256', secret).update(`${timestamp}.POST.${path}.${raw}`).digest('hex');
const a = Buffer.from(expected);
const b = Buffer.from(signature);
if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return reject('bad_signature');

const payload = JSON.parse(raw);
if (payload.eventId !== eventId) return reject('event_id_mismatch');

// Replay / retry protection: remember delivered event ids for 7 days (workflow static data).
const store = $getWorkflowStaticData('global');
store.delivered = store.delivered || {};
const weekAgo = Date.now() - 7 * 86400000;
for (const [id, at] of Object.entries(store.delivered)) if (at < weekAgo) delete store.delivered[id];
const duplicate = Boolean(store.delivered[eventId]);

return [{ json: { valid: true, duplicate, eventId, payload } }];
"""

BUILD = r"""
// Uses only the fields it needs: recipient name/email, tool name, dates, event.
const { payload } = $json;
const first = (payload.recipient.name || 'there').split(' ')[0];
const who = payload.counterpartFirstName || 'A neighbor';
const dates = `${payload.startDate} to ${payload.endDate}`;
const messages = {
  requested: `${who} would like to borrow your ${payload.toolName} (${dates}). Open LendLoop to approve or decline.`,
  approved: `Good news: ${who} approved your request for the ${payload.toolName} (${dates}).`,
  declined: `Your request for the ${payload.toolName} (${dates}) was declined.`,
  cancelled: `${who} cancelled their request for your ${payload.toolName} (${dates}).`,
  returned: `${who} marked the ${payload.toolName} as returned. Thanks for borrowing responsibly.`,
};
const text = messages[payload.event];
if (!text) throw new Error(`Unknown event: ${payload.event}`);
return [{ json: {
  eventId: $json.eventId,
  to: payload.recipient.email,
  subject: `LendLoop: ${payload.toolName}`,
  text: `Hi ${first}, ${text}`,
} }];
"""

SEND = r"""
// Mock delivery: logs the notification. Swap this node for an Email (SMTP), Slack or
// Discord node that uses n8n credentials; the input already has to / subject / text.
const n = $json;
console.log(`[LendLoop notification] to=${n.to ?? '(no email on file)'} subject="${n.subject}" text="${n.text}"`);
return [{ json: { eventId: n.eventId, delivered: true, channel: 'log' } }];
"""

MARK = r"""
// Only mark the event as delivered after the notification succeeded, so a failure
// returns 5xx to Convex and Convex retries the same (deduplicated) event.
const store = $getWorkflowStaticData('global');
store.delivered = store.delivered || {};
store.delivered[$json.eventId] = Date.now();
return [{ json: { ok: true } }];
"""

nodes1 = [
    {"parameters": {"httpMethod": "POST", "path": "lendloop-requests", "responseMode": "responseNode", "options": {"rawBody": True}},
     "id": nid("Webhook"), "name": "Convex webhook", "type": "n8n-nodes-base.webhook", "typeVersion": 2, "position": [0, 300],
     "webhookId": nid("webhook-id")},
    code("Verify signature", VERIFY, [220, 300]),
    {"parameters": {"conditions": {"boolean": [{"value1": "={{ $json.valid }}", "value2": True}]}},
     "id": nid("Valid?"), "name": "Valid?", "type": "n8n-nodes-base.if", "typeVersion": 1, "position": [440, 300]},
    {"parameters": {"respondWith": "json", "responseBody": "={{ JSON.stringify({ ok: false, error: $json.reason }) }}", "options": {"responseCode": 401}},
     "id": nid("Reject"), "name": "Reject (401)", "type": "n8n-nodes-base.respondToWebhook", "typeVersion": 1.1, "position": [660, 460]},
    {"parameters": {"conditions": {"boolean": [{"value1": "={{ $json.duplicate }}", "value2": True}]}},
     "id": nid("Duplicate?"), "name": "Already delivered?", "type": "n8n-nodes-base.if", "typeVersion": 1, "position": [660, 220]},
    {"parameters": {"respondWith": "json", "responseBody": "={{ JSON.stringify({ ok: true, duplicate: true }) }}", "options": {"responseCode": 200}},
     "id": nid("AckDup"), "name": "Acknowledge duplicate", "type": "n8n-nodes-base.respondToWebhook", "typeVersion": 1.1, "position": [880, 100]},
    code("Build notification", BUILD, [880, 320]),
    code("Send notification (mock)", SEND, [1100, 320]),
    code("Mark delivered", MARK, [1320, 320]),
    {"parameters": {"respondWith": "json", "responseBody": "={{ JSON.stringify({ ok: true }) }}", "options": {"responseCode": 200}},
     "id": nid("Ack"), "name": "Acknowledge", "type": "n8n-nodes-base.respondToWebhook", "typeVersion": 1.1, "position": [1540, 320]},
]
conn1 = connect(
    ("Convex webhook", "Verify signature", 0),
    ("Verify signature", "Valid?", 0),
    ("Valid?", "Already delivered?", 0),
    ("Valid?", "Reject (401)", 1),
    ("Already delivered?", "Acknowledge duplicate", 0),
    ("Already delivered?", "Build notification", 1),
    ("Build notification", "Send notification (mock)", 0),
    ("Send notification (mock)", "Mark delivered", 0),
    ("Mark delivered", "Acknowledge", 0),
)

# ---------------------------------------------------------------- 2. Overdue reminders
FETCH_SIGN = SIGN_HELPER + r"""
const secret = $env.LENDLOOP_N8N_SECRET;
const base = $env.LENDLOOP_CONVEX_SITE_URL; // e.g. https://happy-animal-123.convex.site
if (!secret || !base) throw new Error('LENDLOOP_N8N_SECRET and LENDLOOP_CONVEX_SITE_URL must be set');
const path = '/automation/overdue-loans';
return [{ json: { url: base.replace(/\/$/, '') + path, headers: signRequest(secret, 'GET', path, '') } }];
"""

SPLIT = r"""
// One item per overdue loan. No loans -> no items -> the workflow ends quietly.
const { date, loans } = $json;
return (loans || []).map((loan) => ({ json: { ...loan, reminderDate: date } }));
"""

REMIND = r"""
// Mock reminder (log). Replace with an Email/Slack node using n8n credentials.
// A failure here is recorded as "failed" in Convex instead of being lost.
try {
  const first = ($json.borrower.name || 'there').split(' ')[0];
  const days = $json.daysOverdue;
  const text = `Hi ${first}, the ${$json.toolName} was due back on ${$json.dueDate} (${days} day${days === 1 ? '' : 's'} ago). Please return it or contact the lender.`;
  console.log(`[LendLoop reminder] to=${$json.borrower.email ?? '(no email on file)'} text="${text}"`);
  return { json: { loanId: $json.loanId, reminderDate: $json.reminderDate, status: 'sent' } };
} catch (error) {
  return { json: { loanId: $json.loanId, reminderDate: $json.reminderDate, status: 'failed', detail: String(error.message).slice(0, 200) } };
}
"""

WRITE_SIGN = SIGN_HELPER + r"""
const secret = $env.LENDLOOP_N8N_SECRET;
const base = $env.LENDLOOP_CONVEX_SITE_URL;
const path = '/automation/reminders';
// The exact string that is signed is the exact string that is sent (raw body).
const body = JSON.stringify({ loanId: $json.loanId, reminderDate: $json.reminderDate, status: $json.status, detail: $json.detail });
return { json: { url: base.replace(/\/$/, '') + path, body, headers: signRequest(secret, 'POST', path, body) } };
"""

CHECK = r"""
// Surface any rejected write-back as a workflow error (-> error workflow), never silently.
const failures = $input.all().filter((item) => item.json.ok !== true);
if (failures.length) throw new Error(`${failures.length} reminder write-back(s) rejected: ${JSON.stringify(failures.map((f) => f.json))}`);
return [{ json: { recorded: $input.all().length, duplicates: $input.all().filter((i) => i.json.duplicate).length } }];
"""

retry = {"retryOnFail": True, "maxTries": 3, "waitBetweenTries": 5000}
nodes2 = [
    {"parameters": {"rule": {"interval": [{"field": "cronExpression", "expression": "0 8 * * *"}]}},
     "id": nid("Daily"), "name": "Every day at 08:00 UTC", "type": "n8n-nodes-base.scheduleTrigger", "typeVersion": 1.2, "position": [0, 300]},
    code("Sign request", FETCH_SIGN, [220, 300]),
    {"parameters": {"url": "={{ $json.url }}", "sendHeaders": True, "specifyHeaders": "json", "jsonHeaders": "={{ JSON.stringify($json.headers) }}", "options": {"timeout": 10000}},
     "id": nid("Fetch"), "name": "Fetch overdue loans", "type": "n8n-nodes-base.httpRequest", "typeVersion": 4.2, "position": [440, 300], **retry},
    code("One item per loan", SPLIT, [660, 300]),
    code("Send reminder (mock)", REMIND, [880, 300], each=True),
    code("Sign write-back", WRITE_SIGN, [1100, 300], each=True),
    {"parameters": {"method": "POST", "url": "={{ $json.url }}", "sendHeaders": True, "specifyHeaders": "json", "jsonHeaders": "={{ JSON.stringify($json.headers) }}",
                    "sendBody": True, "contentType": "raw", "rawContentType": "application/json", "body": "={{ $json.body }}", "options": {"timeout": 10000}},
     "id": nid("WriteBack"), "name": "Record reminder in Convex", "type": "n8n-nodes-base.httpRequest", "typeVersion": 4.2, "position": [1320, 300], **retry},
    code("Check write-backs", CHECK, [1540, 300]),
]
conn2 = connect(
    ("Every day at 08:00 UTC", "Sign request", 0),
    ("Sign request", "Fetch overdue loans", 0),
    ("Fetch overdue loans", "One item per loan", 0),
    ("One item per loan", "Send reminder (mock)", 0),
    ("Send reminder (mock)", "Sign write-back", 0),
    ("Sign write-back", "Record reminder in Convex", 0),
    ("Record reminder in Convex", "Check write-backs", 0),
)

# ---------------------------------------------------------------- 3. Error workflow
ALERT = r"""
// Makes failed runs visible. Logs only workflow/node/error metadata, never payload data.
const e = $json;
const summary = {
  workflow: e.workflow?.name,
  node: e.execution?.lastNodeExecuted,
  error: e.execution?.error?.message,
  executionUrl: e.execution?.url,
  at: new Date().toISOString(),
};
console.error('[LendLoop automation failure]', JSON.stringify(summary));
// Swap/extend with a Slack or Email node (n8n credentials) to page a human.
return [{ json: summary }];
"""
nodes3 = [
    {"parameters": {}, "id": nid("ErrorTrigger"), "name": "Error Trigger", "type": "n8n-nodes-base.errorTrigger", "typeVersion": 1, "position": [0, 300]},
    code("Alert (mock)", ALERT, [220, 300]),
]
conn3 = connect(("Error Trigger", "Alert (mock)", 0))

files = {
    "01-request-notification.json": workflow("lendloopRequest1", "LendLoop: request notifications", nodes1, conn1),
    "02-overdue-reminders.json": workflow("lendloopOverdue1", "LendLoop: daily overdue reminders", nodes2, conn2),
    "03-error-workflow.json": workflow(ERROR_WF_ID, "LendLoop: error workflow", nodes3, conn3, error_workflow=False),
}
OUT.mkdir(parents=True, exist_ok=True)
for fname, wf in files.items():
    (OUT / fname).write_text(json.dumps(wf, indent=2) + "\n")
    print("wrote", fname)
