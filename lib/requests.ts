import { and, eq, inArray } from "drizzle-orm";
import { audit } from "@/lib/audit";
import { reviewRequests } from "@/lib/db/schema";
import { withTenant, type Db } from "@/lib/db/tenant";
import { SEND_JOB, sendJobKey } from "@/lib/jobs/names";
import { postgresQueue } from "@/lib/jobs/queue";

/**
 * Releases the requests that were held because sending was off (or the WhatsApp number was not set up yet).
 * Each one is sent after the business's usual delay, counted from now, not from when the event arrived.
 * Call it after turning sending on. Safe to call again: a request already released is not touched.
 */
export async function releaseHeldRequests(db: Db, tenantId: string, delayMinutes: number, actor: string): Promise<number> {
  return withTenant(db, tenantId, async (tx) => {
    const runAt = new Date(Date.now() + delayMinutes * 60_000);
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
      .where(and(eq(reviewRequests.tenantId, tenantId), inArray(reviewRequests.id, requestIds), inArray(reviewRequests.status, ["scheduled", "held"])))
      .returning({ id: reviewRequests.id });
    for (const { id } of cancelled) await postgresQueue.cancel(tx, tenantId, sendJobKey(id));
    if (cancelled.length) await audit(tx, tenantId, actor, "requests.cancelled", "review_request", null, { count: cancelled.length });
    return cancelled.length;
  });
}
