import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { customers, messageSends, reviewRequests, suppressions, tenantWhatsapp } from "@/lib/db/schema";
import { withTenant, type Db } from "@/lib/db/tenant";
import { sendJobKey } from "@/lib/jobs/names";
import { postgresQueue } from "@/lib/jobs/queue";
import { log } from "@/lib/log";

/**
 * Meta's WhatsApp webhook: one address for message status updates and for what customers write back.
 *
 *   GET   the one-time handshake when the webhook is registered in Meta's dashboard.
 *   POST  signed with the app secret (X-Hub-Signature-256). An unsigned or wrongly signed call is refused, and if the
 *         secret is not configured every call is refused: this endpoint changes data, so it never runs unverified.
 *
 * Updates can arrive late, twice, or out of order. Handling each is idempotent, a status only ever moves forward, and an
 * error on our side answers 500 so that Meta delivers the batch again.
 */

export interface WebhookConfig {
  appSecret?: string;
  verifyToken?: string;
}

const MAX_BODY = 1024 * 1024;

const payloadSchema = z.object({
  entry: z
    .array(
      z.object({
        changes: z
          .array(
            z.object({
              value: z.object({
                statuses: z
                  .array(
                    z.object({
                      id: z.string(),
                      status: z.string(),
                      errors: z.array(z.object({ code: z.number().optional(), title: z.string().optional() })).optional(),
                      pricing: z.object({ category: z.string().optional() }).optional(),
                    })
                  )
                  .optional(),
                messages: z.array(z.object({ from: z.string(), type: z.string().optional(), text: z.object({ body: z.string() }).optional() })).optional(),
              }),
            })
          )
          .default([]),
      })
    )
    .default([]),
});

const respond = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

function validSignature(secret: string, raw: string, header: string | null): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", secret).update(raw).digest();
  const given = Buffer.from(header.slice(7), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function handleWhatsAppWebhook(request: Request, db: Db, config: WebhookConfig): Promise<Response> {
  if (request.method === "GET") {
    const url = new URL(request.url);
    const ok = config.verifyToken && url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === config.verifyToken;
    return ok ? new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 }) : respond(403, { ok: false });
  }

  if (!config.appSecret) return respond(503, { ok: false, error: "not configured" });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return respond(413, { ok: false });
  const raw = await request.text();
  if (raw.length > MAX_BODY) return respond(413, { ok: false });
  if (!validSignature(config.appSecret, raw, request.headers.get("x-hub-signature-256"))) {
    log("warn", "whatsapp webhook rejected: bad signature");
    return respond(401, { ok: false });
  }

  let parsed: z.infer<typeof payloadSchema>;
  try {
    parsed = payloadSchema.parse(JSON.parse(raw));
  } catch {
    // Signed, but not something we understand (Meta sends other kinds of notice too). Nothing to do, nothing to retry.
    return respond(200, { ok: true, ignored: true });
  }

  let failures = 0;
  for (const change of parsed.entry.flatMap((entry) => entry.changes)) {
    for (const status of change.value.statuses ?? []) {
      await applyStatus(db, status).catch((error) => {
        failures++;
        log("error", "whatsapp status failed", { error: error instanceof Error ? error.message : String(error) });
      });
    }
    for (const message of change.value.messages ?? []) {
      if (message.type === "text" && message.text && isStop(message.text.body)) {
        await applyStop(db, message.from.replace(/\D/g, "")).catch((error) => {
          failures++;
          log("error", "whatsapp stop failed", { error: error instanceof Error ? error.message : String(error) });
        });
      }
    }
  }
  return failures ? respond(500, { ok: false }) : respond(200, { ok: true });
}

// What counts as asking to stop. Deliberately short: "cancel" or "end" are too likely to mean something else.
const STOP_WORDS = /^(stop|stop all|stopall|unsubscribe|opt ?out|quit|do not message|don'?t message)\W*$/i;
export const isStop = (text: string) => STOP_WORDS.test(text.trim().replace(/\s+/g, " "));

const RANK: Record<string, number> = { queued: 0, unknown: 0, failed: 0, sent: 1, delivered: 2, read: 3 };

async function applyStatus(db: Db, update: { id: string; status: string; errors?: Array<{ code?: number; title?: string }>; pricing?: { category?: string } }) {
  const found = await db.execute(sql`select * from resolve_message(${update.id})`);
  const row = found.rows[0] as { message_id: string; tenant_id: string; request_id: string } | undefined;
  if (!row) return; // not a message of ours (for example an owner alert), or not recorded yet

  await withTenant(db, row.tenant_id, async (tx) => {
    const [message] = await tx.select().from(messageSends).where(eq(messageSends.id, row.message_id)).for("update");
    if (!message) return;

    const category = update.pricing?.category;
    if (category && category !== message.templateCategory) {
      await tx.update(messageSends).set({ templateCategory: category }).where(eq(messageSends.id, message.id));
      // Meta decides the category, and it decides the price. A change must not go unnoticed.
      const [config] = await tx.select({ known: tenantWhatsapp.templateCategory }).from(tenantWhatsapp);
      if (config && config.known !== category) {
        await tx.update(tenantWhatsapp).set({ templateCategory: category, updatedAt: new Date() }).where(eq(tenantWhatsapp.tenantId, row.tenant_id));
        if (config.known) await audit(tx, row.tenant_id, "system:whatsapp", "template.category_changed", "tenant_whatsapp", row.tenant_id, { from: config.known, to: category });
      }
    }

    if (update.status === "failed") {
      // "Delivered" or "read" is proof the message arrived, so a late "failed" does not undo it.
      if (message.status === "delivered" || message.status === "read") return;
      const first = update.errors?.[0];
      const error = first ? `WhatsApp could not deliver the message (error ${first.code ?? "?"}${first.title ? `: ${first.title}` : ""}).` : "WhatsApp could not deliver the message.";
      await tx.update(messageSends).set({ status: "failed", error, updatedAt: new Date() }).where(eq(messageSends.id, message.id));
      await tx.update(reviewRequests).set({ status: "failed" }).where(and(eq(reviewRequests.id, row.request_id), eq(reviewRequests.status, "sent")));
      return;
    }

    const next = update.status;
    if (!(next in RANK) || next === "queued" || next === "unknown" || next === "failed") return;
    // Only forward: "sent" arriving after "delivered" changes nothing. A "failed" row that turns out delivered is corrected.
    if (RANK[next] > RANK[message.status] || message.status === "failed") {
      await tx.update(messageSends).set({ status: next as "sent" | "delivered" | "read", error: null, updatedAt: new Date() }).where(eq(messageSends.id, message.id));
    }
  });
}

/** A customer wrote STOP: they are never asked again, by any business that has them, and what is waiting is cancelled. */
async function applyStop(db: Db, phone: string) {
  if (!/^[0-9]{8,15}$/.test(phone)) return;
  const found = await db.execute(sql`select * from resolve_phone(${phone})`);
  for (const { tenant_id: tenantId } of found.rows as Array<{ tenant_id: string }>) {
    await withTenant(db, tenantId, async (tx) => {
      await tx.insert(suppressions).values({ tenantId, phone, reason: "stop" }).onConflictDoNothing({ target: [suppressions.tenantId, suppressions.phone] });
      const owned = tx.select({ id: customers.id }).from(customers).where(eq(customers.phone, phone));
      const cancelled = await tx
        .update(reviewRequests)
        .set({ status: "cancelled" })
        .where(and(inArray(reviewRequests.customerId, owned), inArray(reviewRequests.status, ["scheduled", "held"])))
        .returning({ id: reviewRequests.id });
      for (const { id } of cancelled) await postgresQueue.cancel(tx, tenantId, sendJobKey(id));
      await audit(tx, tenantId, "system:whatsapp", "customer.stop", "customer", null, { cancelled: cancelled.length });
    });
  }
}
