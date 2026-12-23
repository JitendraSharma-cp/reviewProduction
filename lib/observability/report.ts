// Sends server errors to Sentry when SENTRY_DSN is set, and does nothing otherwise. Written against Sentry's public envelope
// endpoint so no SDK is needed (the SDK wraps the whole build and adds a lot of code). Only the message, the error type and
// a short stack go out. Never request bodies, headers, phone numbers, tokens or the contents of `fields` beyond ids.
// Unverified against a live Sentry project: check the first real event arrives (see plan/12-operations.md).

const SAFE_TAGS = new Set(["tenantId", "requestId", "jobId", "type", "attempts"]);
const TIMEOUT_MS = 2000;

type Dsn = { endpoint: string; key: string };

export function parseDsn(dsn: string | undefined): Dsn | null {
  if (!dsn || !URL.canParse(dsn)) return null;
  const url = new URL(dsn);
  const project = url.pathname.replace(/^\/+|\/+$/g, "").split("/").pop();
  if (!url.username || !project || !/^\d+$/.test(project)) return null;
  return { endpoint: `${url.protocol}//${url.host}/api/${project}/envelope/`, key: url.username };
}

/** Database and library errors can quote the offending row, so digit runs and addresses are masked before anything leaves. */
export function scrubText(text: string): string {
  return text.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]").replace(/\+?\d[\d\s().-]{6,}\d/g, "[number]").slice(0, 500);
}

export function buildEvent(message: string, fields: Record<string, unknown>, error?: unknown): Record<string, unknown> {
  const tags: Record<string, string> = {};
  for (const [key, value] of Object.entries(fields)) if (SAFE_TAGS.has(key) && (typeof value === "string" || typeof value === "number")) tags[key] = String(value).slice(0, 64);
  const original = error instanceof Error ? error : null;
  return {
    event_id: crypto.randomUUID().replaceAll("-", ""),
    timestamp: Date.now() / 1000,
    platform: "node",
    level: "error",
    environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "development",
    message: { formatted: scrubText(message) },
    tags,
    ...(original ? { exception: { values: [{ type: original.name, value: scrubText(original.message) }] }, extra: { stack: scrubText((original.stack ?? "").split("\n").slice(0, 8).join("\n")) } } : {}),
  };
}

export function reportError(message: string, fields: Record<string, unknown> = {}, error?: unknown): void {
  const dsn = parseDsn(process.env.SENTRY_DSN);
  if (!dsn) return;
  const event = buildEvent(message, fields, error);
  const body = [JSON.stringify({ event_id: event.event_id, sent_at: new Date().toISOString() }), JSON.stringify({ type: "event" }), JSON.stringify(event)].join("\n");
  // Fire and forget: reporting must never slow down or break the request that failed.
  void fetch(dsn.endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-sentry-envelope", "x-sentry-auth": `Sentry sentry_version=7, sentry_client=feedback-platform/1.0, sentry_key=${dsn.key}` },
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => undefined);
}
