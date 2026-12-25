import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { newSourceCredentials } from "@/lib/intake/credentials";
import { handleWebhook } from "@/lib/intake/handler";
import { runTick, type JobHandler } from "@/lib/jobs/tick";
import { cancelRequests, releaseHeldRequests } from "@/lib/requests";
import type { SendResult, TemplateMessage, WhatsAppClient } from "@/lib/whatsapp/client";
import { sendRequestJob } from "@/lib/whatsapp/sender";
import { dbReady, openTestDb, type TestDb } from "./helpers/db";
import { seedJob, seedRequest, seedTenant } from "./helpers/seed";

// The send job against the real database as app_user, with a FAKE WhatsApp client: no message leaves this machine.

const master = randomBytes(32);

function fakeClient(script: SendResult | SendResult[] | ((m: TemplateMessage) => SendResult)) {
  const calls: TemplateMessage[] = [];
  let i = 0;
  const client: WhatsAppClient = {
    async sendTemplate(message) {
      calls.push(message);
      if (typeof script === "function") return script(message);
      if (Array.isArray(script)) return script[Math.min(i++, script.length - 1)];
      return script;
    },
  };
  return { client, calls };
}
const sentOk = (id = "wamid.OK"): SendResult => ({ kind: "sent", messageId: id });

describe.skipIf(!dbReady)("sending a request", () => {
  let t: TestDb;
  const saved: Record<string, string | undefined> = {};
  const setEnv = (values: Record<string, string>) => {
    for (const [k, v] of Object.entries(values)) {
      saved[k] ??= process.env[k];
      process.env[k] = v;
    }
  };

  beforeAll(() => {
    t = openTestDb();
    setEnv({ MASTER_KEY: master.toString("base64") });
  });
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterAll(async () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await t.close();
  }, 60_000);

  const one = async (text: string, values: unknown[]) => (await t.owner.query(text, values)).rows[0];
  const request = (id: string) => one("select status from review_requests where id = $1", [id]).then((r) => r.status as string);
  const sends = async (requestId: string) => (await t.owner.query("select send_key, status, provider_message_id, error, template from message_sends where request_id = $1 order by send_key", [requestId])).rows;
  const jobOf = async (requestId: string) => one("select id, status, attempts, last_error from jobs where payload->>'requestId' = $1", [requestId]);
  const audits = async (tenantId: string) => (await t.owner.query("select action from audit_log where tenant_id = $1 order by at", [tenantId])).rows.map((r) => r.action as string);

  /** Runs the tick for this test's tenant only: a job of anyone else is pushed back untouched. */
  const tick = (tenantId: string, client: WhatsAppClient) => {
    const handler: JobHandler = (db, job) => (job.tenantId === tenantId ? sendRequestJob(db, job, { client }) : Promise.resolve({ kind: "retry" as const, error: "not this test", delaySeconds: 3600 }));
    return runTick(t.db, { handlers: { send_request: handler }, batch: 20 });
  };

  describe("the normal send", () => {
    it("sends the template with the customer's details and the link token on both buttons, and records Meta's id", async () => {
      const tenantId = await seedTenant(t, "ok");
      const r = await seedRequest(t, tenantId, { name: "Asha Shah", service: "Hair colour" });
      const { client, calls } = fakeClient(sentOk("wamid.AAA"));
      await tick(tenantId, client);

      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ phoneNumberId: "5550001111", token: "tenant-own-token", to: r.phone, template: "review_buttons", bodyParams: ["Asha Shah", "Hair colour"], buttonParams: [r.token, r.token] });
      expect(await request(r.requestId)).toBe("sent");
      expect(await sends(r.requestId)).toEqual([{ send_key: `req:${r.requestId}:1`, status: "sent", provider_message_id: "wamid.AAA", error: null, template: "review_buttons" }]);
      expect((await jobOf(r.requestId)).status).toBe("done");
    });

    it("uses the business name when the service is unknown", async () => {
      const tenantId = await seedTenant(t, "defaults");
      const r = await seedRequest(t, tenantId, { service: null });
      const { client, calls } = fakeClient(sentOk());
      await tick(tenantId, client);
      expect(calls[0].template).toBe("review_buttons");
      expect(calls[0].bodyParams[1]).toMatch(/^p5-test defaults/);
      expect(await request(r.requestId)).toBe("sent");
    });

    it("never sends the same request twice, however often the job runs", async () => {
      const tenantId = await seedTenant(t, "twice");
      const r = await seedRequest(t, tenantId);
      const { client, calls } = fakeClient(sentOk());
      await tick(tenantId, client);
      // The job is run again, as if the tick had been called twice or a stale lease ran out.
      await t.owner.query("update jobs set status = 'pending', run_at = now() - interval '1 minute' where payload->>'requestId' = $1", [r.requestId]);
      await tick(tenantId, client);
      await t.owner.query("delete from jobs where tenant_id = $1", [tenantId]);
      await seedJob(t, tenantId, r.requestId);
      await tick(tenantId, client);
      expect(calls).toHaveLength(1);
      expect(await sends(r.requestId)).toHaveLength(1);
    });

    it("sends once when two workers handle the same job at the same moment", async () => {
      const tenantId = await seedTenant(t, "race");
      const r = await seedRequest(t, tenantId);
      const { client, calls } = fakeClient(sentOk());
      const claimed = { id: "x", tenantId, key: "k", type: "send_request", payload: { requestId: r.requestId }, attempts: 1 };
      await Promise.all([sendRequestJob(t.db, claimed, { client }), sendRequestJob(t.db, claimed, { client })]);
      expect(calls).toHaveLength(1);
      expect(await sends(r.requestId)).toHaveLength(1);
    });
  });

  describe("when it must not send", () => {
    it("holds the request when sending was switched off after it was scheduled", async () => {
      const tenantId = await seedTenant(t, "off", { sending: false });
      const r = await seedRequest(t, tenantId);
      const { client, calls } = fakeClient(sentOk());
      await tick(tenantId, client);
      expect(calls).toHaveLength(0);
      expect(await request(r.requestId)).toBe("held");
      expect(await audits(tenantId)).toContain("send.held");
    });

    it("holds the request when the business is paused", async () => {
      const tenantId = await seedTenant(t, "paused");
      const r = await seedRequest(t, tenantId);
      await seedTenant(t, "unused");
      await t.owner.query("update tenants set status = 'paused' where id = $1", [tenantId]);
      const { client, calls } = fakeClient(sentOk());
      // A paused business's jobs are not claimed at all: call the job directly, as a race would.
      const outcome = await sendRequestJob(t.db, { id: "x", tenantId, key: "k", type: "send_request", payload: { requestId: r.requestId }, attempts: 1 }, { client });
      expect(outcome).toEqual({ kind: "done" });
      expect(calls).toHaveLength(0);
      expect(await request(r.requestId)).toBe("held");
    });

    it("cancels the request when the customer is on the STOP list", async () => {
      const tenantId = await seedTenant(t, "stop");
      const r = await seedRequest(t, tenantId);
      await t.owner.query("insert into suppressions (tenant_id, phone, reason) values ($1, $2, 'stop')", [tenantId, r.phone]);
      const { client, calls } = fakeClient(sentOk());
      await tick(tenantId, client);
      expect(calls).toHaveLength(0);
      expect(await request(r.requestId)).toBe("cancelled");
    });

    it("does nothing for a request that is already cancelled, sent or escalated", async () => {
      const tenantId = await seedTenant(t, "settled");
      const { client, calls } = fakeClient(sentOk());
      const ids = [];
      for (const status of ["cancelled", "sent", "escalated", "link_opened", "failed"]) ids.push((await seedRequest(t, tenantId, { status })).requestId);
      await tick(tenantId, client);
      expect(calls).toHaveLength(0);
      expect(await Promise.all(ids.map(request))).toEqual(["cancelled", "sent", "escalated", "link_opened", "failed"]);
    });

    it("holds it, with the reason in the audit log, when WhatsApp is not set up for the business", async () => {
      for (const mode of ["disabled", "none"] as const) {
        const tenantId = await seedTenant(t, `unset-${mode}`, { mode });
        const r = await seedRequest(t, tenantId);
        const { client, calls } = fakeClient(sentOk());
        await tick(tenantId, client);
        expect(calls).toHaveLength(0);
        expect(await request(r.requestId)).toBe("held");
        expect(await audits(tenantId)).toContain("send.held");
      }
    });

    it("holds it when the business has no message template of its own", async () => {
      const tenantId = await seedTenant(t, "no-template", { template: null });
      const r = await seedRequest(t, tenantId);
      const { client, calls } = fakeClient(sentOk());
      await tick(tenantId, client);
      expect(calls).toHaveLength(0);
      expect(await request(r.requestId)).toBe("held");
    });

    it("holds it for a business still marked with the removed shared CreatPix number, and never uses a platform number", async () => {
      const tenantId = await seedTenant(t, "legacy-shared", { mode: "none" });
      await t.owner.query("insert into tenant_whatsapp (tenant_id, sender_mode, client_template) values ($1, 'shared', 'review_buttons')", [tenantId]);
      const r = await seedRequest(t, tenantId);
      const { client, calls } = fakeClient(sentOk());
      await tick(tenantId, client);
      expect(calls).toHaveLength(0);
      expect(await request(r.requestId)).toBe("held");
    });

    it("never touches a request that belongs to another business", async () => {
      const a = await seedTenant(t, "cross-a");
      const b = await seedTenant(t, "cross-b");
      const theirs = await seedRequest(t, b, { job: false });
      const { client, calls } = fakeClient(sentOk());
      const outcome = await sendRequestJob(t.db, { id: "x", tenantId: a, key: "k", type: "send_request", payload: { requestId: theirs.requestId }, attempts: 1 }, { client });
      expect(outcome).toMatchObject({ kind: "dead" });
      expect(calls).toHaveLength(0);
      expect(await request(theirs.requestId)).toBe("scheduled");
    });
  });

  describe("a business's own number", () => {
    it("decrypts the token, uses the tenant's number, and writes the read to the access log", async () => {
      const tenantId = await seedTenant(t, "own", { mode: "own", ownToken: "tenant-secret-token", masterKey: master });
      const r = await seedRequest(t, tenantId);
      const { client, calls } = fakeClient(sentOk());
      await tick(tenantId, client);
      expect(calls[0]).toMatchObject({ phoneNumberId: "5550001111", token: "tenant-secret-token" });
      const log = await one("select count(*)::int as n from secret_access_log where tenant_id = $1 and field = 'whatsapp_access_token'", [tenantId]);
      expect(log.n).toBe(1);
      expect(await request(r.requestId)).toBe("sent");
    });

    it("keeps the token encrypted at rest", async () => {
      const tenantId = await seedTenant(t, "own-rest", { mode: "own", ownToken: "tenant-secret-token", masterKey: master });
      const stored = await one("select access_token_enc from tenant_whatsapp where tenant_id = $1", [tenantId]);
      expect(stored.access_token_enc).not.toContain("tenant-secret-token");
    });

    it("holds the request when the stored token cannot be decrypted, and does not send", async () => {
      const tenantId = await seedTenant(t, "own-bad", { mode: "own", masterKey: randomBytes(32) }); // encrypted with a different key
      const r = await seedRequest(t, tenantId);
      const { client, calls } = fakeClient(sentOk());
      await tick(tenantId, client);
      expect(calls).toHaveLength(0);
      expect(await request(r.requestId)).toBe("held");
    });
  });

  describe("when WhatsApp says no", () => {
    it("tries again later after a retryable refusal, as a new attempt, and sends once it works", async () => {
      const tenantId = await seedTenant(t, "retry");
      const r = await seedRequest(t, tenantId);
      const { client, calls } = fakeClient([{ kind: "rejected", code: 130429, message: "WhatsApp refused the message (error 130429).", retryable: true }, sentOk("wamid.LATER")]);
      await tick(tenantId, client);
      expect(await request(r.requestId)).toBe("scheduled");
      expect((await jobOf(r.requestId)).status).toBe("pending");
      expect((await sends(r.requestId))[0]).toMatchObject({ send_key: `req:${r.requestId}:1`, status: "failed" });

      await t.owner.query("update jobs set run_at = now() - interval '1 minute' where payload->>'requestId' = $1", [r.requestId]);
      await tick(tenantId, client);
      expect(calls).toHaveLength(2);
      expect(await request(r.requestId)).toBe("sent");
      expect((await sends(r.requestId)).map((s) => [s.send_key, s.status])).toEqual([
        [`req:${r.requestId}:1`, "failed"],
        [`req:${r.requestId}:2`, "sent"],
      ]);
    });

    it("marks the request failed, with the reason, after a refusal that will not fix itself", async () => {
      const tenantId = await seedTenant(t, "final");
      const r = await seedRequest(t, tenantId);
      const { client, calls } = fakeClient({ kind: "rejected", code: 131026, message: "WhatsApp refused the message (error 131026).", retryable: false });
      await tick(tenantId, client);
      expect(calls).toHaveLength(1);
      expect(await request(r.requestId)).toBe("failed");
      expect((await sends(r.requestId))[0]).toMatchObject({ status: "failed", error: expect.stringContaining("131026") });
      expect((await jobOf(r.requestId)).status).toBe("failed");
    });

    it("gives up after five tries at a retryable error, and marks the request failed", async () => {
      const tenantId = await seedTenant(t, "exhausted");
      const r = await seedRequest(t, tenantId);
      await t.owner.query("update jobs set attempts = 4 where payload->>'requestId' = $1", [r.requestId]);
      const { client } = fakeClient({ kind: "rejected", code: 130429, message: "throttled", retryable: true });
      await tick(tenantId, client);
      expect(await request(r.requestId)).toBe("failed");
      expect((await jobOf(r.requestId)).status).toBe("failed");
    });
  });

  describe("when the outcome is not known", () => {
    it("records the send as unknown after a timeout, and never sends again by itself", async () => {
      const tenantId = await seedTenant(t, "unknown");
      const r = await seedRequest(t, tenantId);
      const { client, calls } = fakeClient({ kind: "unknown", message: "WhatsApp did not answer in time." });
      await tick(tenantId, client);
      expect(await request(r.requestId)).toBe("failed");
      expect((await sends(r.requestId))[0].status).toBe("unknown");
      expect(await audits(tenantId)).toContain("send.unknown");

      await t.owner.query("delete from jobs where tenant_id = $1", [tenantId]);
      await seedJob(t, tenantId, r.requestId);
      await tick(tenantId, client);
      expect(calls).toHaveLength(1);
    });

    it("does not send again when an earlier attempt never reported back (the process died after the call)", async () => {
      const tenantId = await seedTenant(t, "crashed");
      const r = await seedRequest(t, tenantId);
      await t.owner.query("insert into message_sends (tenant_id, request_id, send_key, status, created_at) values ($1, $2, $3, 'queued', now() - interval '10 minutes')", [tenantId, r.requestId, `req:${r.requestId}:1`]);
      const { client, calls } = fakeClient(sentOk());
      await tick(tenantId, client);
      expect(calls).toHaveLength(0);
      expect(await request(r.requestId)).toBe("failed");
      expect((await sends(r.requestId))[0].status).toBe("unknown");
      expect(await audits(tenantId)).toContain("send.unknown");
    });

    it("waits, without sending, when another worker's attempt is only seconds old", async () => {
      const tenantId = await seedTenant(t, "in-flight");
      const r = await seedRequest(t, tenantId);
      await t.owner.query("insert into message_sends (tenant_id, request_id, send_key, status) values ($1, $2, $3, 'queued')", [tenantId, r.requestId, `req:${r.requestId}:1`]);
      const { client, calls } = fakeClient(sentOk());
      await tick(tenantId, client);
      expect(calls).toHaveLength(0);
      expect(await request(r.requestId)).toBe("scheduled");
      expect((await jobOf(r.requestId)).status).toBe("pending");
    });

    it("repairs a request whose send went through but whose status was not saved", async () => {
      const tenantId = await seedTenant(t, "repair");
      const r = await seedRequest(t, tenantId);
      await t.owner.query("insert into message_sends (tenant_id, request_id, send_key, status, provider_message_id) values ($1, $2, $3, 'delivered', 'wamid.X')", [tenantId, r.requestId, `req:${r.requestId}:1`]);
      const { client, calls } = fakeClient(sentOk());
      await tick(tenantId, client);
      expect(calls).toHaveLength(0);
      expect(await request(r.requestId)).toBe("sent");
    });
  });

  describe("scheduling from intake", () => {
    // One webhook source per business, like in production: the same event sent twice reaches the same source.
    const sources = new Map<string, ReturnType<typeof newSourceCredentials>>();
    const webhook = async (tenantId: string, body: Record<string, unknown>) => {
      let creds = sources.get(tenantId);
      if (!creds) {
        creds = newSourceCredentials();
        sources.set(tenantId, creds);
        await t.owner.query("insert into tenant_sources (tenant_id, type, name, public_key, secret_hash) values ($1, 'webhook', 'PMS', $2, $3)", [tenantId, creds.publicKey, creds.secretHash]);
      }
      return handleWebhook(
        new Request(`http://localhost/api/w/${creds.publicKey}`, { method: "POST", headers: { "content-type": "application/json", "x-webhook-secret": creds.secret }, body: JSON.stringify(body) }),
        creds.publicKey,
        t.db
      );
    };
    const paid = (id: string) => ({ event: "invoice.paid", event_id: id, client_name: "Asha", whatsapp_number: "919876543210" });

    it("writes the send job together with the request, due after the business's delay", async () => {
      const tenantId = await seedTenant(t, "intake-job", { delay: 120 });
      const res = await webhook(tenantId, paid("J-1"));
      expect(res.status).toBe(200);
      const req = await one("select id, status from review_requests where tenant_id = $1", [tenantId]);
      expect(req.status).toBe("scheduled");
      const job = await one("select type, extract(epoch from (run_at - now()))::int as in_seconds from jobs where payload->>'requestId' = $1", [req.id]);
      expect(job.type).toBe("send_request");
      expect(job.in_seconds).toBeGreaterThan(7100);
      expect(job.in_seconds).toBeLessThanOrEqual(7201);
    });

    it("writes no job while sending is off, and one job per request however often the event arrives", async () => {
      const off = await seedTenant(t, "intake-off", { sending: false });
      await webhook(off, paid("J-2"));
      expect(Number((await one("select count(*)::int as n from jobs where tenant_id = $1", [off])).n)).toBe(0);

      const on = await seedTenant(t, "intake-once");
      await webhook(on, paid("J-3"));
      await webhook(on, paid("J-3"));
      expect(Number((await one("select count(*)::int as n from jobs where tenant_id = $1", [on])).n)).toBe(1);
    });

    it("the whole path: an event becomes a sent message after the delay", async () => {
      const tenantId = await seedTenant(t, "end-to-end", { delay: 0 });
      await webhook(tenantId, paid("J-4"));
      const req = await one("select id from review_requests where tenant_id = $1", [tenantId]);
      await t.owner.query("update jobs set run_at = now() - interval '1 second' where tenant_id = $1", [tenantId]);
      const { client, calls } = fakeClient(sentOk("wamid.E2E"));
      await tick(tenantId, client);
      expect(calls).toHaveLength(1);
      expect(calls[0].to).toBe("919876543210");
      expect(await request(req.id)).toBe("sent");
    });
  });

  describe("releasing and cancelling", () => {
    it("releases held requests with the delay counted from now, and a second call changes nothing", async () => {
      const tenantId = await seedTenant(t, "release", { sending: false, delay: 30 });
      const a = await seedRequest(t, tenantId, { status: "held", job: false });
      const b = await seedRequest(t, tenantId, { status: "held", job: false });
      await t.owner.query("update tenant_settings set sending_enabled = true where tenant_id = $1", [tenantId]);

      expect(await releaseHeldRequests(t.db, tenantId, 30 * 60, "test")).toBe(2);
      expect(await releaseHeldRequests(t.db, tenantId, 30 * 60, "test")).toBe(0);
      for (const r of [a, b]) {
        expect(await request(r.requestId)).toBe("scheduled");
        const job = await one("select extract(epoch from (run_at - now()))::int as s from jobs where payload->>'requestId' = $1", [r.requestId]);
        expect(job.s).toBeGreaterThan(1700); // 30 minutes = 1800 seconds
      }
      expect(await audits(tenantId)).toContain("requests.released");
    });

    it("cancels waiting requests and their jobs, but not ones already sent", async () => {
      const tenantId = await seedTenant(t, "cancel");
      const waiting = await seedRequest(t, tenantId);
      const sent = await seedRequest(t, tenantId, { status: "sent", job: false });
      expect(await cancelRequests(t.db, tenantId, [waiting.requestId, sent.requestId], "test")).toBe(1);
      expect(await request(waiting.requestId)).toBe("cancelled");
      expect(await request(sent.requestId)).toBe("sent");
      expect(await jobOf(waiting.requestId)).toBeUndefined();
    });

    it("cannot cancel another business's requests", async () => {
      const a = await seedTenant(t, "cancel-a");
      const b = await seedTenant(t, "cancel-b");
      const theirs = await seedRequest(t, b);
      expect(await cancelRequests(t.db, a, [theirs.requestId], "test")).toBe(0);
      expect(await request(theirs.requestId)).toBe("scheduled");
    });
  });
});
