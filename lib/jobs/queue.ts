import { and, eq, inArray, ne } from "drizzle-orm";
import { jobs } from "@/lib/db/schema";
import type { TenantTx } from "@/lib/db/tenant";

export interface JobSpec {
  /** Unique per tenant. Scheduling the same key again changes nothing, which makes scheduling safe to repeat. */
  key: string;
  tenantId: string;
  type: string;
  runAt: Date;
  payload?: Record<string, unknown>;
}

/**
 * What the business code knows about scheduling. Every call takes the caller's transaction, so a job exists if and only
 * if the thing it is about was committed (a request and its send job cannot drift apart).
 *
 * Today it is a table that the tick endpoint works through. At the first paying client it becomes pg-boss with an
 * always-on worker (pg-boss can share the same transaction), and nothing that calls this changes.
 */
export interface JobQueue {
  schedule(tx: TenantTx, job: JobSpec): Promise<void>;
  /** Like schedule, but an earlier job with the same key that is not running right now waits again, at the new time. */
  reschedule(tx: TenantTx, job: JobSpec): Promise<void>;
  /** Cancels a job that has not started. Returns whether one was cancelled. */
  cancel(tx: TenantTx, tenantId: string, key: string): Promise<boolean>;
}

export const postgresQueue: JobQueue = {
  async schedule(tx, job) {
    await tx
      .insert(jobs)
      .values({ tenantId: job.tenantId, key: job.key, type: job.type, runAt: job.runAt, payload: job.payload ?? {} })
      .onConflictDoNothing({ target: [jobs.tenantId, jobs.key] });
  },

  async reschedule(tx, job) {
    await tx
      .insert(jobs)
      .values({ tenantId: job.tenantId, key: job.key, type: job.type, runAt: job.runAt, payload: job.payload ?? {} })
      .onConflictDoUpdate({
        target: [jobs.tenantId, jobs.key],
        set: { status: "pending", runAt: job.runAt, attempts: 0, lockedUntil: null, lastError: null },
        setWhere: ne(jobs.status, "running"),
      });
  },

  async cancel(tx, tenantId, key) {
    // Only a job that is waiting can be cancelled. One that is running finishes, and its handler checks the request again.
    const removed = await tx
      .delete(jobs)
      .where(and(eq(jobs.tenantId, tenantId), eq(jobs.key, key), inArray(jobs.status, ["pending"])))
      .returning({ id: jobs.id });
    return removed.length > 0;
  },
};
