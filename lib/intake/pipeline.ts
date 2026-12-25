import { randomBytes } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { customers, inboxEvents, reviewRequests, suppressions, tenantSettings } from "@/lib/db/schema";
import { withTenant, type Db, type TenantTx } from "@/lib/db/tenant";
import { postgresQueue } from "@/lib/jobs/queue";
import { SEND_JOB, sendJobKey } from "@/lib/jobs/names";
import { cleanText, extractFields, labelsAt, type FieldMapping } from "./fields";
import { parseTriggerRule, triggerMatches } from "./trigger";

/**
 * What happens to an event after the sender's secret has been checked:
 *   1. save the raw event (committed on its own, so it is never lost),
 *   2. process it: apply the trigger rule, find or create the customer, create the review request.
 * Processing is safe to repeat: a retry from the sender or a replay from the dashboard picks up where it
 * stopped and never creates a second request for the same event.
 */

export interface IntakeSource {
  sourceId: string;
  tenantId: string;
  fieldMapping: FieldMapping;
  triggerRule: unknown;
}

/**
 * "send": the customer has paid, so the message goes out after the business's wait (the default).
 * "pending": entered but not paid yet; it waits for "Mark paid".
 * "ready": imported; it waits for "Start sending".
 */
export type IntakeMode = "send" | "pending" | "ready";

export interface IntakeOptions {
  mode?: IntakeMode;
  /** Customers that came in together from one file. */
  batch?: { id: string; label: string };
}

export type NewStatus = "scheduled" | "held" | "pending" | "ready";

export type IntakeResult =
  | { outcome: "accepted"; eventId: string; requestId: string; held: boolean; status: NewStatus }
  | { outcome: "duplicate"; eventId: string }
  | { outcome: "ignored"; eventId: string; reason: string }
  | { outcome: "held"; eventId: string; reason: string }
  | { outcome: "rejected"; eventId: string; reason: string; field: "name" | "phone" };

/*
 * What a sender has to give: a WhatsApp number, and nothing else. A name, a service, a status and an id are all optional:
 *   - no name:     the business's stand-in ("there" unless it chose another) is used, and a name the customer already has
 *                  is never replaced by the stand-in;
 *   - no service:  the business's default service label, or the business name, is used when the message goes out;
 *   - no status:   the trigger rule decides (by default an event with no status counts);
 *   - no id:       every delivery counts as a new event and asks again. Nothing blocks a repeat. (An event that does carry
 *                  an id is matched by it, so a retry from the sender never asks twice for the same event.)
 *   - no country code on the number: the business's default country (India unless it chose another) is assumed.
 *
 * An event seen before but not acted on (unfinished, failed, or skipped because it was not paid yet) is processed again when
 * it arrives again, with the newer payload: "order.created" followed by "paid" with the same order id must still ask.
 */

const RETRYABLE = ["received", "failed", "ignored"] as const;

const MAX_ERROR = 500;
const linkToken = () => randomBytes(16).toString("base64url");

export async function ingestEvent(db: Db, source: IntakeSource, payload: unknown, rawBody: string, options: IntakeOptions = {}): Promise<IntakeResult> {
  const country = await withTenant(db, source.tenantId, async (tx) => {
    const [row] = await tx.select({ country: tenantSettings.defaultCountry }).from(tenantSettings).where(eq(tenantSettings.tenantId, source.tenantId));
    return row?.country ?? "IN";
  });
  const extracted = extractFields(payload, source.fieldMapping, country, rawBody);
  // With no id of its own, every delivery is stored as its own event (a hash of the body would make the second payment of
  // the same number look like a repeat of the first, for ever), so each one asks again.
  const externalId = extracted.idGiven ? extracted.externalId : `auto:${extracted.externalId.slice(5)}:${randomBytes(6).toString("hex")}`;

  // Step 1: save the raw event. Its own transaction, committed before any processing starts.
  const saved = await withTenant(db, source.tenantId, async (tx) => {
    const inserted = await tx
      .insert(inboxEvents)
      .values({ tenantId: source.tenantId, sourceId: source.sourceId, externalId, rawPayload: payload as object })
      .onConflictDoNothing({ target: [inboxEvents.tenantId, inboxEvents.sourceId, inboxEvents.externalId] })
      .returning({ id: inboxEvents.id });
    if (inserted[0]) return { id: inserted[0].id, existing: false as const };
    const [row] = await tx
      .select({ id: inboxEvents.id, status: inboxEvents.status })
      .from(inboxEvents)
      .where(and(eq(inboxEvents.tenantId, source.tenantId), eq(inboxEvents.sourceId, source.sourceId), eq(inboxEvents.externalId, externalId)));
    return { id: row.id, existing: true as const, status: row.status };
  });

  // Seen before and already dealt with: a duplicate. Seen before but not acted on: take the newer payload and process it.
  if (saved.existing) {
    if (!(RETRYABLE as readonly string[]).includes(saved.status)) return { outcome: "duplicate", eventId: saved.id };
    await withTenant(db, source.tenantId, (tx) =>
      tx
        .update(inboxEvents)
        .set({ rawPayload: payload as object, status: "received", error: null })
        .where(and(eq(inboxEvents.id, saved.id), inArray(inboxEvents.status, [...RETRYABLE])))
    );
  }

  // Step 2: process it.
  try {
    return await withTenant(db, source.tenantId, (tx) => processEvent(tx, source, saved.id, options));
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, MAX_ERROR);
    await withTenant(db, source.tenantId, (tx) =>
      tx.update(inboxEvents).set({ status: "failed", error: message }).where(eq(inboxEvents.id, saved.id))
    ).catch(() => undefined);
    throw error;
  }
}

/** Reprocesses a stored event, for the dashboard's replay button. Uses the stored payload and the current mapping. */
export function replayEvent(db: Db, source: IntakeSource, eventId: string): Promise<IntakeResult> {
  return withTenant(db, source.tenantId, (tx) => processEvent(tx, source, eventId, { force: true }));
}

async function processEvent(tx: TenantTx, source: IntakeSource, eventId: string, options: IntakeOptions & { force?: boolean } = {}): Promise<IntakeResult> {
  // Lock the row: two deliveries of the same event cannot both process it.
  const [event] = await tx
    .select({ status: inboxEvents.status, rawPayload: inboxEvents.rawPayload })
    .from(inboxEvents)
    .where(and(eq(inboxEvents.tenantId, source.tenantId), eq(inboxEvents.id, eventId)))
    .for("update");
  if (!event) throw new Error("event not found");
  if (!options.force && !(RETRYABLE as readonly string[]).includes(event.status)) return { outcome: "duplicate", eventId };

  const finish = async (status: "processed" | "failed" | "held" | "ignored", error: string | null = null) => {
    await tx.update(inboxEvents).set({ status, error, processedAt: new Date() }).where(eq(inboxEvents.id, eventId));
  };

  const payload = event.rawPayload;
  const rawBody = JSON.stringify(payload);
  const [settings] = await tx.select().from(tenantSettings).where(eq(tenantSettings.tenantId, source.tenantId));
  const fields = extractFields(payload, source.fieldMapping, settings?.defaultCountry ?? "IN", rawBody);

  // The trigger rule: is this the kind of event that should ask for a review?
  const rule = parseTriggerRule(source.triggerRule);
  const labels = rule.path ? labelsAt(payload, rule.path) : fields.eventLabels;
  if (!triggerMatches(rule, labels)) {
    const reason = `The event "${labels.join(", ") || "(none)"}" is not one that asks for a review.`;
    await finish("ignored", reason);
    return { outcome: "ignored", eventId, reason };
  }

  if (!fields.phone) {
    const reason = fields.phoneGiven ? "The WhatsApp number could not be read as a phone number." : "No WhatsApp number was found in the event.";
    await finish("failed", reason);
    return { outcome: "rejected", eventId, reason, field: "phone" };
  }

  // The STOP list is checked before anything else is created.
  const [stopped] = await tx.select({ id: suppressions.id }).from(suppressions).where(and(eq(suppressions.tenantId, source.tenantId), eq(suppressions.phone, fields.phone)));
  if (stopped) {
    const reason = "This customer asked not to be messaged.";
    await finish("held", reason);
    return { outcome: "held", eventId, reason };
  }

  const sendingEnabled = settings?.sendingEnabled ?? false;
  const delaySeconds = settings?.sendDelaySeconds ?? 10;
  const mode = options.mode ?? "send";
  // A waiting customer has no send time yet; it is set when marked paid or when sending is started.
  const runAt = new Date(Date.now() + (mode === "send" ? delaySeconds * 1000 : 0));
  // Held until the tenant turns sending on, so nothing goes out by accident.
  const status: NewStatus = mode === "send" ? (sendingEnabled ? "scheduled" : "held") : mode;

  // A name that came with the event is kept. The stand-in is only used for a customer we know nothing else about.
  const standIn = cleanText(settings?.defaultCustomerName ?? "", 40) || "there";
  const [customer] = await tx
    .insert(customers)
    .values({ tenantId: source.tenantId, name: fields.name || standIn, phone: fields.phone })
    .onConflictDoUpdate({ target: [customers.tenantId, customers.phone], set: { name: fields.name ? fields.name : sql`${customers.name}` } })
    .returning({ id: customers.id });

  // The unique index on (tenant, event) makes this a no-op when the request was already made.
  const created = await tx
    .insert(reviewRequests)
    .values({
      tenantId: source.tenantId,
      customerId: customer.id,
      inboxEventId: eventId,
      serviceLabel: fields.service || null,
      status,
      runAt,
      linkToken: linkToken(),
      batchId: options.batch?.id ?? null,
      batchLabel: options.batch?.label ?? null,
    })
    .onConflictDoNothing({ target: [reviewRequests.tenantId, reviewRequests.inboxEventId] })
    .returning({ id: reviewRequests.id });

  const [request] = created.length
    ? created
    : await tx.select({ id: reviewRequests.id }).from(reviewRequests).where(eq(reviewRequests.inboxEventId, eventId));

  // The send job is written in the same transaction as the request: the request exists if and only if its job does.
  // Scheduling the same key again changes nothing, so a retried event cannot queue a second send.
  if (created.length && status === "scheduled") {
    await postgresQueue.schedule(tx, { key: sendJobKey(request.id), tenantId: source.tenantId, type: SEND_JOB, runAt, payload: { requestId: request.id } });
  }

  await finish("processed");
  return { outcome: "accepted", eventId, requestId: request.id, held: status === "held", status };
}

