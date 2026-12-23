import { reportError } from "@/lib/observability/report";

// One JSON line per event, so logs can be searched by tenant and request. Never pass payloads or secrets in.
// As a safety net, values under keys that look sensitive are replaced and long strings are cut, so a slip in a caller does
// not put a token or a customer's message into the logs.

const SENSITIVE_KEY = /pass(word)?|secret|token|authorization|cookie|api[-_]?key|signature|otp|phone|email|message|note|body|payload/i;
const MAX_TEXT = 500;

export function redactFields(fields: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (SENSITIVE_KEY.test(key) && !/^(tenantId|requestId|jobId|messageId|eventId)$/.test(key)) out[key] = "[redacted]";
    else if (typeof value === "string" && value.length > MAX_TEXT) out[key] = `${value.slice(0, MAX_TEXT)}...`;
    else out[key] = value;
  }
  return out;
}

export function log(level: "info" | "warn" | "error", message: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ level, message, at: new Date().toISOString(), ...redactFields(fields) });
  (level === "error" ? console.error : console.log)(line);
  if (level === "error") reportError(message, fields, typeof fields.error === "string" ? new Error(fields.error) : undefined);
}
