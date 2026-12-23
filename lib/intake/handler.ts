import { sql } from "drizzle-orm";
import type { Db } from "@/lib/db/tenant";
import { log } from "@/lib/log";
import { clientKey, hit } from "@/lib/ratelimit";
import { secretMatches } from "./credentials";
import type { FieldMapping } from "./fields";
import { ingestEvent, type IntakeSource } from "./pipeline";

const MAX_BODY_BYTES = 256 * 1024;

export interface WebhookLimits {
  /** Wrong secrets from one address against one source, per ten minutes. Slows down guessing. */
  badSecretsPer10Min: number;
  /** Accepted requests per source per minute. A runaway sender cannot flood the database. */
  perSourcePerMinute: number;
  /** Window lengths in seconds. Only tests change these (a long window cannot roll over in the middle of a slow test). */
  badSecretWindow?: number;
  sourceWindow?: number;
}
const DEFAULT_LIMITS: WebhookLimits = { badSecretsPer10Min: 20, perSourcePerMinute: 600 };

const json = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

const tooMany = (retryAfter: number) =>
  Response.json({ ok: false, error: "too many requests" }, { status: 429, headers: { "cache-control": "no-store", "retry-after": String(retryAfter) } });

/**
 * POST /api/w/<key>. Answers:
 *   200  received (also for duplicates, ignored events and held ones: do not retry)
 *   400  the body is not JSON
 *   401  missing or wrong secret
 *   404  no such source (also when it is switched off, so the answer reveals nothing)
 *   413  body too large
 *   429  too many wrong secrets from one address, or the source sends faster than its limit (Retry-After says when)
 *   422  the event has no usable name or WhatsApp number (it is still stored, for replay)
 *   500  something broke on our side; the sender may retry and the event is picked up again
 */
export async function handleWebhook(request: Request, key: string, db: Db, limits: WebhookLimits = DEFAULT_LIMITS): Promise<Response> {
  const requestId = crypto.randomUUID();
  try {
    // Which source is this? Looked up before the tenant is known, through the one allowed function.
    const found = await db.execute(sql`select * from resolve_source(${key})`);
    const row = found.rows[0] as
      | { source_id: string; tenant_id: string; type: string; secret_hash: string | null; enabled: boolean; field_mapping: FieldMapping; trigger_rule: unknown; default_country: string; tenant_status: string }
      | undefined;
    if (!row || !row.enabled || row.tenant_status !== "active" || !["webhook", "sheet"].includes(row.type)) {
      return json(404, { ok: false, error: "not found" });
    }

    if (!secretMatches(request, row.secret_hash)) {
      log("warn", "webhook rejected: bad secret", { requestId, tenantId: row.tenant_id, sourceId: row.source_id });
      const guesses = await hit(db, `wh:bad:${row.source_id}:${clientKey(request)}`, limits.badSecretsPer10Min, limits.badSecretWindow ?? 10 * 60);
      return guesses.allowed ? json(401, { ok: false, error: "unauthorized" }) : tooMany(guesses.retryAfter);
    }

    // Only requests that proved the secret count here, so strangers cannot use up a real sender's allowance.
    const rate = await hit(db, `wh:src:${row.source_id}`, limits.perSourcePerMinute, limits.sourceWindow ?? 60);
    if (!rate.allowed) {
      log("warn", "webhook rate limited", { requestId, tenantId: row.tenant_id, sourceId: row.source_id });
      return tooMany(rate.retryAfter);
    }

    const declared = Number(request.headers.get("content-length") ?? 0);
    if (declared > MAX_BODY_BYTES) return json(413, { ok: false, error: "body too large" });
    const rawBody = await request.text();
    if (rawBody.length > MAX_BODY_BYTES) return json(413, { ok: false, error: "body too large" });

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return json(400, { ok: false, error: "body is not valid JSON" });
    }

    const source: IntakeSource = {
      sourceId: row.source_id,
      tenantId: row.tenant_id,
      fieldMapping: row.field_mapping ?? {},
      triggerRule: row.trigger_rule,
      defaultCountry: row.default_country,
    };
    const result = await ingestEvent(db, source, payload, rawBody);
    log("info", "webhook processed", { requestId, tenantId: row.tenant_id, sourceId: row.source_id, outcome: result.outcome });

    switch (result.outcome) {
      case "accepted":
        return json(200, { ok: true, status: result.held ? "held" : "accepted", eventId: result.eventId });
      case "duplicate":
        return json(200, { ok: true, status: "duplicate", eventId: result.eventId });
      case "ignored":
        return json(200, { ok: true, status: "ignored", reason: result.reason });
      case "held":
        return json(200, { ok: true, status: "held", reason: result.reason });
      case "rejected":
        return json(422, { ok: false, error: result.reason, field: result.field });
    }
  } catch (error) {
    log("error", "webhook failed", { requestId, error: error instanceof Error ? error.message : String(error) });
    return json(500, { ok: false, error: "internal error" });
  }
}
