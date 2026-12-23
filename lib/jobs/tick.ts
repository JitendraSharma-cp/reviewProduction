import { eq, sql } from "drizzle-orm";
import { jobs, systemState } from "@/lib/db/schema";
import { withTenant, type Db } from "@/lib/db/tenant";
import { log } from "@/lib/log";

export interface ClaimedJob {
  id: string;
  tenantId: string;
  key: string;
  type: string;
  payload: Record<string, unknown>;
  /** How many times this job has been claimed, this time included. */
  attempts: number;
}

export type JobOutcome =
  | { kind: "done" }
  /** Try again later. The delay grows with each attempt unless the handler picks one. */
  | { kind: "retry"; error: string; delaySeconds?: number }
  /** Give up and keep the job as failed, so the dashboard can show why. */
  | { kind: "dead"; error: string };

export type JobHandler = (db: Db, job: ClaimedJob) => Promise<JobOutcome>;

export interface TickOptions {
  handlers: Record<string, JobHandler>;
  /** Jobs taken in one tick. Kept small: a tick must finish inside the caller's time limit. */
  batch?: number;
  /** A job not finished within this many seconds is taken again by the next tick. */
  leaseSeconds?: number;
  /** Stop starting new jobs after this long. cron-job.org gives up after 30 seconds. */
  budgetMs?: number;
}

export interface TickResult {
  claimed: number;
  done: number;
  retried: number;
  dead: number;
  released: number;
}

export const MAX_ATTEMPTS = 5;
const MAX_ERROR = 500;

/** 2, 4, 8, 16 minutes, never more than an hour. */
const backoffSeconds = (attempts: number) => Math.min(60 * 2 ** attempts, 3600);

/** Records that a tick ran, for the health check. */
async function noteTick(db: Db, result?: TickResult) {
  const value = { at: new Date().toISOString(), ...(result ?? {}) };
  await db
    .insert(systemState)
    .values({ key: "last_tick", value })
    .onConflictDoUpdate({ target: systemState.key, set: { value, updatedAt: sql`now()` } });
}

/** When the last tick ran, or null if none has. */
export async function lastTickAt(db: Db): Promise<Date | null> {
  const [row] = await db.select({ value: systemState.value }).from(systemState).where(eq(systemState.key, "last_tick"));
  const at = (row?.value as { at?: string } | undefined)?.at;
  return at ? new Date(at) : null;
}

export async function runTick(db: Db, options: TickOptions): Promise<TickResult> {
  const { handlers, batch = 5, leaseSeconds = 120, budgetMs = 20_000 } = options;
  const started = Date.now();
  const result: TickResult = { claimed: 0, done: 0, retried: 0, dead: 0, released: 0 };
  await noteTick(db);

  const { rows } = await db.execute(sql`select * from claim_due_jobs(${batch}, ${leaseSeconds})`);
  const claimed: ClaimedJob[] = rows.map((row) => {
    const r = row as { id: string; tenant_id: string; key: string; type: string; payload: Record<string, unknown>; attempts: number };
    return { id: r.id, tenantId: r.tenant_id, key: r.key, type: r.type, payload: r.payload ?? {}, attempts: r.attempts };
  });
  result.claimed = claimed.length;

  for (const job of claimed) {
    // Out of time: hand the job back untouched, so the next tick takes it at once and it does not wait out its lease.
    if (Date.now() - started > budgetMs) {
      await withTenant(db, job.tenantId, (tx) =>
        tx
          .update(jobs)
          .set({ status: "pending", lockedUntil: null, attempts: sql`greatest(${jobs.attempts} - 1, 0)` })
          .where(eq(jobs.id, job.id))
      );
      result.released++;
      continue;
    }

    let outcome: JobOutcome;
    try {
      const handler = handlers[job.type];
      outcome = handler ? await handler(db, job) : { kind: "dead", error: `No handler for job type "${job.type}".` };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log("error", "job crashed", { jobId: job.id, tenantId: job.tenantId, type: job.type, attempts: job.attempts, error: message });
      outcome = { kind: "retry", error: message };
    }

    // A job that keeps asking to be retried is given up on at the fifth attempt.
    if (outcome.kind === "retry" && job.attempts >= MAX_ATTEMPTS) outcome = { kind: "dead", error: `Gave up after ${job.attempts} attempts: ${outcome.error}` };

    await withTenant(db, job.tenantId, async (tx) => {
      if (outcome.kind === "done") {
        await tx.update(jobs).set({ status: "done", lockedUntil: null, lastError: null }).where(eq(jobs.id, job.id));
      } else if (outcome.kind === "retry") {
        const delay = outcome.delaySeconds ?? backoffSeconds(job.attempts);
        await tx
          .update(jobs)
          .set({ status: "pending", lockedUntil: null, lastError: outcome.error.slice(0, MAX_ERROR), runAt: sql`now() + make_interval(secs => ${delay})` })
          .where(eq(jobs.id, job.id));
      } else {
        await tx.update(jobs).set({ status: "failed", lockedUntil: null, lastError: outcome.error.slice(0, MAX_ERROR) }).where(eq(jobs.id, job.id));
      }
    });
    if (outcome.kind === "done") result.done++;
    else if (outcome.kind === "retry") result.retried++;
    else result.dead++;
  }

  await noteTick(db, result);
  return result;
}
