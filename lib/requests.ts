import { and, eq, inArray, sql } from "drizzle-orm";
import { audit } from "@/lib/audit";
import { reviewRequests, tenants, tenantSettings, tenantWhatsapp } from "@/lib/db/schema";
import { withTenant, type Db, type TenantTx } from "@/lib/db/tenant";
import { SEND_JOB, sendJobKey } from "@/lib/jobs/names";
import { postgresQueue } from "@/lib/jobs/queue";

/**
 * What staff can do with a request that has not gone out yet: mark it paid, start sending an imported list, cancel it, or
 * release the ones held while sending was off. Every function names the tenant, and the database enforces it too.
 */

/** Statuses of a request whose message has not gone out. */
const NOT_SENT = ["scheduled", "held", "pending", "ready"] as const;

/** Why a message cannot go out for this business right now, or null when it can. */
export async function sendingProblem(tx: TenantTx, tenantId: string): Promise<string | null> {
  const [tenant] = await tx.select({ status: tenants.status }).from(tenants).where(eq(tenants.id, tenantId));
  if (tenant?.status !== "active") return "This business is paused.";
  const [settings] = await tx.select({ on: tenantSettings.sendingEnabled }).from(tenantSettings).where(eq(tenantSettings.tenantId, tenantId));
  if (!settings?.on) return "Sending is switched off. Turn it on in Settings first.";
  const [wa] = await tx.select().from(tenantWhatsapp).where(eq(tenantWhatsapp.tenantId, tenantId));
  if (!wa || wa.senderMode !== "own" || !wa.phoneNumberId || !wa.accessTokenEnc || !wa.clientTemplate) return "WhatsApp is not set up for this business yet. Ask your provider.";
  return null;
}

export type PaidResult = { ok: true; status: "scheduled" | "held"; delaySeconds: number } | { ok: false; reason: string };

/**
 * The customer has paid: the message goes out after the business's usual wait, or is held if sending is off. Only a request
 * that is still waiting (not paid yet, or imported and not started) can be marked, so pressing twice sends once.
 */
export async function markPaid(db: Db, tenantId: string, requestId: string, actor: string): Promise<PaidResult> {
  return withTenant(db, tenantId, async (tx): Promise<PaidResult> => {
    const [request] = await tx
      .select({ status: reviewRequests.status })
      .from(reviewRequests)
      .where(and(eq(reviewRequests.tenantId, tenantId), eq(reviewRequests.id, requestId)))
      .for("update");
    if (!request) return { ok: false, reason: "That customer could not be found." };
    if (request.status !== "pending" && request.status !== "ready") return { ok: false, reason: "This customer is already marked as paid." };

    const [settings] = await tx.select({ on: tenantSettings.sendingEnabled, delay: tenantSettings.sendDelaySeconds }).from(tenantSettings).where(eq(tenantSettings.tenantId, tenantId));
    const status = settings?.on ? "scheduled" : "held";
    const delaySeconds = settings?.delay ?? 10;
    const runAt = new Date(Date.now() + delaySeconds * 1000);
    await tx.update(reviewRequests).set({ status, runAt, paidAt: new Date() }).where(eq(reviewRequests.id, requestId));
    if (status === "scheduled") await postgresQueue.reschedule(tx, { key: sendJobKey(requestId), tenantId, type: SEND_JOB, runAt, payload: { requestId } });
    await audit(tx, tenantId, actor, "requests.paid", "review_request", requestId, { status });
    return { ok: true, status, delaySeconds };
  });
}

/** The waits "Start sending" offers between two messages, in seconds. The tick that sends runs about once a minute. */
export const GAP_CHOICES = [30, 60, 120, 300] as const;
export const DEFAULT_GAP_SECONDS = 60;
export const BATCH_ID_PATTERN = /^[0-9a-f-]{36}$/i;

export type StartResult = { ok: true; count: number; gapSeconds: number } | { ok: false; reason: string };

/**
 * "Start sending" for imported customers: one message every `gapSeconds`, oldest first, so a long list does not go out in
 * one burst. Only customers still waiting are started, so pressing it again starts nothing twice. The whole schedule is
 * written in one statement, so a long list costs about the same as a short one.
 */
export async function startBatch(db: Db, tenantId: string, input: { batchId?: string; gapSeconds: number }, actor: string): Promise<StartResult> {
  const gap = Number(input.gapSeconds);
  if (!(GAP_CHOICES as readonly number[]).includes(gap)) return { ok: false, reason: "Choose how long to wait between messages." };
  if (input.batchId && !BATCH_ID_PATTERN.test(input.batchId)) return { ok: false, reason: "That list could not be found." };

  return withTenant(db, tenantId, async (tx): Promise<StartResult> => {
    const problem = await sendingProblem(tx, tenantId);
    if (problem) return { ok: false, reason: problem };
    const onlyThisList = input.batchId ? sql`and batch_id = ${input.batchId}` : sql``;
    const started = await tx.execute(sql`
      with waiting as (
        select id, created_at from review_requests
        where tenant_id = ${tenantId} and status = 'ready' ${onlyThisList}
        for update
      ), ordered as (
        select id, row_number() over (order by created_at, id) - 1 as position from waiting
      ), moved as (
        update review_requests r set status = 'scheduled', run_at = now() + make_interval(secs => (o.position * ${gap}::int)::double precision)
        from ordered o where r.id = o.id
        returning r.id, r.run_at
      )
      insert into jobs (tenant_id, key, type, run_at, payload)
      select ${tenantId}::uuid, ${sendJobKey("")}::text || m.id, ${SEND_JOB}::text, m.run_at, jsonb_build_object('requestId', m.id) from moved m
      on conflict (tenant_id, key) do update set status = 'pending', run_at = excluded.run_at, attempts = 0, last_error = null, locked_until = null
      returning id`);
    const count = started.rows.length;
    if (count) await audit(tx, tenantId, actor, "requests.started", "review_request", null, { count, gapSeconds: gap });
    return { ok: true, count, gapSeconds: gap };
  });
}

/** Drops what is left of an imported list: customers not started and not yet paid. Sent ones are not touched. */
export async function discardBatch(db: Db, tenantId: string, batchId: string, actor: string): Promise<number> {
  if (!BATCH_ID_PATTERN.test(batchId)) return 0;
  return withTenant(db, tenantId, async (tx) => {
    const dropped = await tx
      .update(reviewRequests)
      .set({ status: "cancelled" })
      .where(and(eq(reviewRequests.tenantId, tenantId), eq(reviewRequests.batchId, batchId), inArray(reviewRequests.status, ["ready", "pending"])))
      .returning({ id: reviewRequests.id });
    if (dropped.length) await audit(tx, tenantId, actor, "requests.list_discarded", "review_request", null, { count: dropped.length });
    return dropped.length;
  });
}

/**
 * Releases the requests that were held because sending was off (or the WhatsApp number was not set up yet).
 * Each one is sent after the business's usual delay, counted from now, not from when the event arrived.
 * Call it after turning sending on. Safe to call again: a request already released is not touched.
 */
export async function releaseHeldRequests(db: Db, tenantId: string, delaySeconds: number, actor: string): Promise<number> {
  return withTenant(db, tenantId, async (tx) => {
    const runAt = new Date(Date.now() + delaySeconds * 1000);
    const released = await tx
      .update(reviewRequests)
      .set({ status: "scheduled", runAt })
      .where(and(eq(reviewRequests.tenantId, tenantId), eq(reviewRequests.status, "held")))
      .returning({ id: reviewRequests.id });
    for (const { id } of released) {
      // An earlier job for the same request may still exist (the sender held it): it is reused, not duplicated.
      await postgresQueue.cancel(tx, tenantId, sendJobKey(id));
      await postgresQueue.schedule(tx, { key: sendJobKey(id), tenantId, type: SEND_JOB, runAt, payload: { requestId: id } });
    }
    if (released.length) await audit(tx, tenantId, actor, "requests.released", "review_request", null, { count: released.length });
    return released.length;
  });
}

/** Cancels requests that have not gone out yet. Returns how many were cancelled. */
export async function cancelRequests(db: Db, tenantId: string, requestIds: string[], actor: string): Promise<number> {
  if (requestIds.length === 0) return 0;
  return withTenant(db, tenantId, async (tx) => {
    const cancelled = await tx
      .update(reviewRequests)
      .set({ status: "cancelled" })
      .where(and(eq(reviewRequests.tenantId, tenantId), inArray(reviewRequests.id, requestIds), inArray(reviewRequests.status, [...NOT_SENT])))
      .returning({ id: reviewRequests.id });
    for (const { id } of cancelled) await postgresQueue.cancel(tx, tenantId, sendJobKey(id));
    if (cancelled.length) await audit(tx, tenantId, actor, "requests.cancelled", "review_request", null, { count: cancelled.length });
    return cancelled.length;
  });
}
