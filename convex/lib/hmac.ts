/**
 * HMAC-SHA256 request signing shared by both directions of the n8n integration.
 *
 * Signed string: `${timestamp}.${method}.${path}.${body}`
 * Headers:       X-LendLoop-Timestamp: <unix seconds>
 *                X-LendLoop-Signature: v1=<hex digest>
 *
 * Binding the method and path stops a valid signature for one endpoint from being
 * replayed against another; the timestamp window limits replay of captured requests.
 */
export const TIMESTAMP_HEADER = "X-LendLoop-Timestamp";
export const SIGNATURE_HEADER = "X-LendLoop-Signature";
export const MAX_SKEW_SECONDS = 300;

const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function signingString(timestamp: string, method: string, path: string, body: string) {
  return `${timestamp}.${method.toUpperCase()}.${path}.${body}`;
}

export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}

export async function sign(secret: string, method: string, path: string, body: string, nowMs = Date.now()) {
  const timestamp = Math.floor(nowMs / 1000).toString();
  const digest = await hmacHex(secret, signingString(timestamp, method, path, body));
  return { [TIMESTAMP_HEADER]: timestamp, [SIGNATURE_HEADER]: `v1=${digest}` };
}

/** Constant-time comparison so the check does not leak how many characters matched. */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export type VerifyResult = { ok: true } | { ok: false; reason: string };

export async function verify(
  secret: string | undefined,
  method: string,
  path: string,
  body: string,
  timestamp: string | null,
  signature: string | null,
  nowMs = Date.now(),
): Promise<VerifyResult> {
  if (!secret) return { ok: false, reason: "server_not_configured" };
  if (!timestamp || !signature) return { ok: false, reason: "missing_signature" };
  const ts = Number(timestamp);
  if (!Number.isInteger(ts) || Math.abs(nowMs / 1000 - ts) > MAX_SKEW_SECONDS) {
    return { ok: false, reason: "stale_timestamp" };
  }
  const expected = `v1=${await hmacHex(secret, signingString(timestamp, method, path, body))}`;
  return timingSafeEqual(expected, signature) ? { ok: true } : { ok: false, reason: "bad_signature" };
}
