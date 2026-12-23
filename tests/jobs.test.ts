import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { withTenant } from "@/lib/db/tenant";
import { postgresQueue } from "@/lib/jobs/queue";
import { lastTickAt, MAX_ATTEMPTS, runTick, type JobHandler } from "@/lib/jobs/tick";
import { dbReady, openTestDb, type TestDb } from "./helpers/db";
import { seedTenant } from "./helpers/seed";

// The job table, the claim function and the tick, against the real database as app_user.

describe.skipIf(!dbReady)("job queue and tick", () => {
  let t: TestDb;

  beforeAll(() => {
    t = openTestDb();
  });
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterAll(() => t.close(), 60_000);

  const job = async (tenantId: string, key: string, type = "t_test", when = "now() - interval '1 minute'") =>
    (await t.owner.query(`insert into jobs (tenant_id, key, type, payload, run_at) values ($1, $2, $3, '{}', ${when}) returning id`, [tenantId, key, type])).rows[0].id as string;
  const row = async (id: string) => (await t.owner.query("select status, attempts, last_error, locked_until, run_at > now() as later from jobs where id = $1", [id])).rows[0];
  const claim = async (limit: number, lease = 120) => (await t.db.execute(sql`select * from claim_due_jobs(${limit}, ${lease})`)).rows as Array<{ id: string; attempts: number }>;

  describe("scheduling", () => {
    it("scheduling the same key twice leaves one job", async () => {
      const tenantId = await seedTenant(t, "queue-dup");
      const spec = { key: "k1", tenantId, type: "t_test", runAt: new Date(Date.now() + 3600_000) };
      await withTenant(t.db, tenantId, (tx) => postgresQueue.schedule(tx, spec));
      await withTenant(t.db, tenantId, (tx) => postgresQueue.schedule(tx, spec));
      expect(Number((await t.owner.query("select count(*)::int as n from jobs where tenant_id = $1", [tenantId])).rows[0].n)).toBe(1);
    });

    it("cancels a waiting job, but not one that is running", async () => {
      const tenantId = await seedTenant(t, "queue-cancel");
      const waiting = await job(tenantId, "wait", "t_test", "now() + interval '1 hour'");
      const running = await job(tenantId, "run");
      await claim(50); // takes "run" (due); "wait" is not due
      expect(await withTenant(t.db, tenantId, (tx) => postgresQueue.cancel(tx, tenantId, "wait"))).toBe(true);
      expect(await withTenant(t.db, tenantId, (tx) => postgresQueue.cancel(tx, tenantId, "run"))).toBe(false);
      expect(await row(waiting)).toBeUndefined();
      expect((await row(running)).status).toBe("running");
    });

    it("cannot cancel another tenant's job", async () => {
      const a = await seedTenant(t, "queue-iso-a");
      const b = await seedTenant(t, "queue-iso-b");
      const id = await job(b, "same-key", "t_test", "now() + interval '1 hour'");
      expect(await withTenant(t.db, a, (tx) => postgresQueue.cancel(tx, a, "same-key"))).toBe(false);
      expect((await row(id)).status).toBe("pending");
    });
  });

  describe("claiming", () => {
    it("takes only due jobs and leases them", async () => {
      const tenantId = await seedTenant(t, "claim-due");
      const due = await job(tenantId, "due");
      const later = await job(tenantId, "later", "t_test", "now() + interval '1 hour'");
      const taken = await claim(50);
      expect(taken.map((r) => r.id)).toContain(due);
      expect(taken.map((r) => r.id)).not.toContain(later);
      const claimed = await row(due);
      expect(claimed.status).toBe("running");
      expect(claimed.attempts).toBe(1);
      expect(claimed.locked_until).not.toBeNull();
    });

    it("never gives the same job to two ticks that overlap", async () => {
      const tenantId = await seedTenant(t, "claim-race");
      const ids = await Promise.all(Array.from({ length: 8 }, (_, i) => job(tenantId, `race-${i}`)));
      const batches = await Promise.all([claim(3), claim(3), claim(3), claim(3)]);
      const taken = batches.flat().map((r) => r.id).filter((id) => ids.includes(id));
      expect(new Set(taken).size).toBe(taken.length);
      expect(taken).toHaveLength(8);
    });

    it("leaves a job alone while its lease runs, and takes it again when the lease has run out", async () => {
      const tenantId = await seedTenant(t, "claim-lease");
      const id = await job(tenantId, "lease");
      expect((await claim(50)).map((r) => r.id)).toContain(id);
      expect((await claim(50)).map((r) => r.id)).not.toContain(id);
      await t.owner.query("update jobs set locked_until = now() - interval '1 second' where id = $1", [id]);
      const again = (await claim(50)).find((r) => r.id === id);
      expect(again?.attempts).toBe(2);
    });

    it("skips the jobs of a paused business", async () => {
      const tenantId = await seedTenant(t, "claim-paused", { status: "paused" });
      const id = await job(tenantId, "paused");
      expect((await claim(50)).map((r) => r.id)).not.toContain(id);
      expect((await row(id)).status).toBe("pending");
    });
  });

  describe("running a tick", () => {
    const only = (tenantId: string, handler: JobHandler): JobHandler => async (db, j) => (j.tenantId === tenantId ? handler(db, j) : { kind: "retry", error: "not this test's job", delaySeconds: 3600 });

    it("marks a finished job done and records the tick", async () => {
      const tenantId = await seedTenant(t, "tick-done");
      const id = await job(tenantId, "ok");
      const result = await runTick(t.db, { handlers: { t_test: only(tenantId, async () => ({ kind: "done" })) }, batch: 20 });
      expect(result.done).toBeGreaterThanOrEqual(1);
      expect((await row(id)).status).toBe("done");
      const at = await lastTickAt(t.db);
      expect(Date.now() - at!.getTime()).toBeLessThan(60_000);
    });

    it("puts a job that asks for a retry back, later, with the reason", async () => {
      const tenantId = await seedTenant(t, "tick-retry");
      const id = await job(tenantId, "again");
      await runTick(t.db, { handlers: { t_test: only(tenantId, async () => ({ kind: "retry", error: "WhatsApp is busy", delaySeconds: 600 })) }, batch: 20 });
      const after = await row(id);
      expect(after).toMatchObject({ status: "pending", attempts: 1, last_error: "WhatsApp is busy", later: true });
      expect(after.locked_until).toBeNull();
    });

    it("treats a crashing handler as a retry, and keeps the error", async () => {
      const tenantId = await seedTenant(t, "tick-crash");
      const id = await job(tenantId, "boom");
      await runTick(t.db, {
        handlers: {
          t_test: only(tenantId, async () => {
            throw new Error("database went away");
          }),
        },
        batch: 20,
      });
      expect(await row(id)).toMatchObject({ status: "pending", last_error: "database went away", later: true });
    });

    it("gives up after the last attempt and keeps the job as failed", async () => {
      const tenantId = await seedTenant(t, "tick-dead");
      const id = await job(tenantId, "last");
      await t.owner.query("update jobs set attempts = $2 where id = $1", [id, MAX_ATTEMPTS - 1]);
      await runTick(t.db, { handlers: { t_test: only(tenantId, async () => ({ kind: "retry", error: "still failing" })) }, batch: 20 });
      const after = await row(id);
      expect(after.status).toBe("failed");
      expect(after.last_error).toMatch(/Gave up after 5 attempts: still failing/);
    });

    it("fails a job with no handler instead of leaving it to be claimed forever", async () => {
      const tenantId = await seedTenant(t, "tick-nohandler");
      const id = await job(tenantId, "mystery", "t_unknown_type");
      await runTick(t.db, { handlers: { t_test: only(tenantId, async () => ({ kind: "done" })), t_unknown_type: undefined as never }, batch: 20 });
      expect(await row(id)).toMatchObject({ status: "failed" });
      expect((await row(id)).last_error).toMatch(/No handler/);
    });

    it("hands back a claimed job it has no time left for, without using up an attempt", async () => {
      const tenantId = await seedTenant(t, "tick-budget");
      const id = await job(tenantId, "late");
      const handler = vi.fn(async () => ({ kind: "done" }) as const);
      const result = await runTick(t.db, { handlers: { t_test: only(tenantId, handler) }, batch: 20, budgetMs: -1 });
      expect(result.released).toBeGreaterThanOrEqual(1);
      expect(handler).not.toHaveBeenCalled();
      expect(await row(id)).toMatchObject({ status: "pending", attempts: 0 });
      expect((await row(id)).locked_until).toBeNull();
    });

    it("runs a job as its own business: the handler's writes cannot touch another tenant", async () => {
      const a = await seedTenant(t, "tick-iso-a");
      const b = await seedTenant(t, "tick-iso-b");
      const jobA = await job(a, "mine");
      const jobB = await job(b, "theirs", "t_test", "now() + interval '1 hour'");
      await runTick(t.db, { handlers: { t_test: only(a, async () => ({ kind: "done" })) }, batch: 20 });
      expect((await row(jobA)).status).toBe("done");
      expect((await row(jobB)).status).toBe("pending");
    });
  });
});
