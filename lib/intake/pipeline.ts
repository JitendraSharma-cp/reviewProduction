import { randomBytes } from "node:crypto";
import { and, eq, gt, isNull, ne, or } from "drizzle-orm";
import { customers, inboxEvents, reviewRequests, suppressions, tenantSettings } from "@/lib/db/schema";
import { withTenant, type Db, type TenantTx } from "@/lib/db/tenant";
import { postgresQueue } from "@/lib/jobs/queue";
import { SEND_JOB, sendJobKey } from "@/lib/jobs/names";
import { extractFields, labelsAt, type FieldMapping } from "./fields";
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
  defaultCountry: string;
  /** When above 0, a number that already got a request in this many hours is not asked again. */
  cooldownHours?: number;
}

export type IntakeResult =
  | { outcome: "accepted"; eventId: string; requestId: string; held: boolean }
  | { outcome: "duplicate"; eventId: string }
  | { outcome: "ignored"; eventId: string; reason: string }
  | { outcome: "held"; eventId: string; reason: string }
  | { outcome: "rejected"; eventId: string; reason: string; field: "name" | "phone" };

const RETRYABLE = ["received", "failed"] as const;

const MAX_ERROR = 500;
const linkToken = () => randomBytes(16).toString("base64url");

export async function ingestEvent(db: Db, source: IntakeSource, payload: unknown, rawBody: string): Promise<IntakeResult> {
  const { externalId } = extractFields(payload, source.fieldMapping, source.defaultCountry, rawBody);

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

  // Seen before and already dealt with: a duplicate. Seen before but never finished: process it now.
  if (saved.existing && !(RETRYABLE as readonly string[]).includes(saved.status)) return { outcome: "duplicate", eventId: saved.id };

  // Step 2: process it.
  try {
    return await withTenant(db, source.tenantId, (tx) => processEvent(tx, source, saved.id));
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

async function processEvent(tx: TenantTx, source: IntakeSource, eventId: string, options: { force?: boolean } = {}): Promise<IntakeResult> {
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
  const fields = extractFields(payload, source.fieldMapping, source.defaultCountry, rawBody);

  // The trigger rule: is this the kind of event that should ask for a review?
  const rule = parseTriggerRule(source.triggerRule);
  const labels = rule.path ? labelsAt(payload, rule.path) : fields.eventLabels;
  if (!triggerMatches(rule, labels)) {
    const reason = `The event "${labels.join(", ") || "(none)"}" is not one that asks for a review.`;
    await finish("ignored", reason);
    return { outcome: "ignored", eventId, reason };
  }

  if (!fields.name) {
    const reason = "No client name was found in the event.";
    await finish("failed", reason);
    return { outcome: "rejected", eventId, reason, field: "name" };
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

  // Optional cooldown, used by the public form so one number cannot be asked again and again.
  if ((source.cooldownHours ?? 0) > 0) {
    const since = new Date(Date.now() - (source.cooldownHours ?? 0) * 3_600_000);
    const [recent] = await tx
      .select({ id: reviewRequests.id })
      .from(reviewRequests)
      .innerJoin(customers, and(eq(customers.tenantId, reviewRequests.tenantId), eq(customers.id, reviewRequests.customerId)))
      .where(and(eq(reviewRequests.tenantId, source.tenantId), eq(customers.phone, fields.phone), gt(reviewRequests.createdAt, since), or(isNull(reviewRequests.inboxEventId), ne(reviewRequests.inboxEventId, eventId))))
      .limit(1);
    if (recent) {
      const reason = "This number was asked recently.";
      await finish("ignored", reason);
      return { outcome: "ignored", eventId, reason };
    }
  }

  const [settings] = await tx.select().from(tenantSettings).where(eq(tenantSettings.tenantId, source.tenantId));
  const sendingEnabled = settings?.sendingEnabled ?? false;
  const delayMinutes = settings?.sendDelayMinutes ?? 120;
  const runAt = new Date(Date.now() + delayMinutes * 60_000);

  const [customer] = await tx
    .insert(customers)
    .values({ tenantId: source.tenantId, name: fields.name, phone: fields.phone })
    .onConflictDoUpdate({ target: [customers.tenantId, customers.phone], set: { name: fields.name } })
    .returning({ id: customers.id });

  // The unique index on (tenant, event) makes this a no-op when the request was already made.
  const created = await tx
    .insert(reviewRequests)
    .values({
      tenantId: source.tenantId,
      customerId: customer.id,
      inboxEventId: eventId,
      serviceLabel: fields.service || null,
      // Held until the tenant turns sending on, so nothing goes out by accident.
      status: sendingEnabled ? "scheduled" : "held",
      runAt,
      linkToken: linkToken(),
    })
    .onConflictDoNothing({ target: [reviewRequests.tenantId, reviewRequests.inboxEventId] })
    .returning({ id: reviewRequests.id });

  const [request] = created.length
    ? created
    : await tx.select({ id: reviewRequests.id }).from(reviewRequests).where(eq(reviewRequests.inboxEventId, eventId));

  // The send job is written in the same transaction as the request: the request exists if and only if its job does.
  // Scheduling the same key again changes nothing, so a retried event cannot queue a second send.
  if (created.length && sendingEnabled) {
    await postgresQueue.schedule(tx, { key: sendJobKey(request.id), tenantId: source.tenantId, type: SEND_JOB, runAt, payload: { requestId: request.id } });
  }

  await finish("processed");
  return { outcome: "accepted", eventId, requestId: request.id, held: !sendingEnabled };
}

