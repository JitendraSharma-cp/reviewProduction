import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Analyzer } from "@/lib/ai/analysis";
import { ensureQuickMessages } from "@/lib/ai/quick";
import { saveAi, saveForm, saveProfile } from "@/lib/business-settings";
import { listFeedback, requestDetail, waitingBatches } from "@/lib/dashboard/queries";
import { escalationJob, submitPrivateFeedback } from "@/lib/escalation";
import { customerReplyJob, resolvedFollowupJob, resolveFeedback } from "@/lib/feedback";
import { buildItems, importRows } from "@/lib/intake/importer";
import { ingestEvent, type IntakeSource } from "@/lib/intake/pipeline";
import { quickAdd } from "@/lib/intake/quickadd";
import { ensureDefaultSources, loadTenantSource } from "@/lib/intake/sources";
import { ESCALATION_JOB, REPLY_JOB, RESOLVED_JOB, SEND_JOB } from "@/lib/jobs/names";
import { runTick, type ClaimedJob, type JobHandler, type JobOutcome } from "@/lib/jobs/tick";
import { discardBatch, markPaid, startBatch } from "@/lib/requests";
import type { Db } from "@/lib/db/tenant";
import type { TemplateMessage, WhatsAppClient } from "@/lib/whatsapp/client";
import { sendRequestJob } from "@/lib/whatsapp/sender";
import { adminReady, dbReady, openTestDb, randomPhone, type TestDb } from "./helpers/db";
import { seedRequest, seedTenant } from "./helpers/seed";

// The whole customer flow against the real database as app_user: not paid yet, paid, imported and started, private
// feedback, the automatic apology and "resolved, please review us". WhatsApp and the AI are fakes.

const master = randomBytes(32);
const PLACE = "ChIJk-6QF66bXjkRJhE1lPArl4U";
const APOLOGY = "We are very sorry you had to wait so long. We will do better next time.";

function fakeClient() {
  const calls: TemplateMessage[] = [];
  const client: WhatsAppClient = {
    async sendTemplate(message) {
      calls.push(message);
      return { kind: "sent", messageId: `wamid.${randomUUID()}` };
    },
  };
  return { client, calls };
}
const analyzer: Analyzer = { analyze: async () => ({ summary: "Waited too long.", urgency: "medium", suggestedReply: APOLOGY, source: "ai", model: "fake-model" }) };

describe.skipIf(!dbReady)("the customer flow", () => {
  let t: TestDb;
  const saved: Record<string, string | undefined> = {};

  beforeAll(() => {
    t = openTestDb();
    saved.MASTER_KEY = process.env.MASTER_KEY;
    process.env.MASTER_KEY = master.toString("base64");
  });
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterAll(async () => {
    if (saved.MASTER_KEY === undefined) delete process.env.MASTER_KEY;
    else process.env.MASTER_KEY = saved.MASTER_KEY;
    await t.close();
  }, 60_000);

  const one = async (text: string, values: unknown[] = []) => (await t.owner.query(text, values)).rows[0];
  const all = async (text: string, values: unknown[] = []) => (await t.owner.query(text, values)).rows;
  const business = async (label: string, opts: Parameters<typeof seedTenant>[2] = {}) => {
    const tenantId = await seedTenant(t, `flow-${label}`, opts);
    await ensureDefaultSources(t.owner, tenantId);
    return tenantId;
  };
  /** Runs one kind of job for one business, pulling its jobs forward first (this machine's clock may run ahead of the database's). */
  const tick = async (tenantId: string, type: string, run: (db: Db, job: ClaimedJob) => Promise<JobOutcome>) => {
    await t.owner.query("update jobs set run_at = least(run_at, now() - interval '1 second') where tenant_id = $1 and type = $2 and status = 'pending'", [tenantId, type]);
    const handler: JobHandler = (db, job) => (job.tenantId === tenantId ? run(db, job) : Promise.resolve({ kind: "retry" as const, error: "not this test", delaySeconds: 3600 }));
    await runTick(t.db, { handlers: { [type]: handler }, batch: 20 });
  };

  describe("added by hand, not paid yet", () => {
    it("waits with nothing queued until marked paid, then goes out once", async () => {
      const tenantId = await business("pending");
      const added = await quickAdd(t.db, tenantId, { phone: randomPhone(), paid: false });
      expect(added).toMatchObject({ ok: true, result: { outcome: "accepted", status: "pending" } });
      const requestId = added.ok && added.result.outcome === "accepted" ? added.result.requestId : "";
      expect(await all("select id from jobs where tenant_id = $1", [tenantId])).toHaveLength(0);

      expect(await markPaid(t.db, tenantId, requestId, "user:test")).toMatchObject({ ok: true, status: "scheduled" });
      expect(await markPaid(t.db, tenantId, requestId, "user:test")).toMatchObject({ ok: false });
      expect((await one("select status, paid_at from review_requests where id = $1", [requestId])).paid_at).not.toBeNull();

      const { client, calls } = fakeClient();
      await tick(tenantId, SEND_JOB, (db, job) => sendRequestJob(db, job, { client }));
      expect(calls).toHaveLength(1);
      expect((await one("select status from review_requests where id = $1", [requestId])).status).toBe("sent");
    });

    it("is held, not sent, when marked paid while sending is off, and another business cannot mark it", async () => {
      const tenantId = await business("pending-off", { sending: false });
      const other = await business("pending-other");
      const added = await quickAdd(t.db, tenantId, { phone: randomPhone(), paid: false });
      const requestId = added.ok && added.result.outcome === "accepted" ? added.result.requestId : "";
      expect(await markPaid(t.db, other, requestId, "user:test")).toMatchObject({ ok: false });
      expect(await markPaid(t.db, tenantId, requestId, "user:test")).toMatchObject({ ok: true, status: "held" });
      expect(await all("select id from jobs where tenant_id = $1", [tenantId])).toHaveLength(0);
    });
  });

  describe("an imported list", () => {
    const sheet = () => ({
      headers: ["Mobile", "Status"],
      rows: [
        [randomPhone(), "Paid"],
        [randomPhone(), "Done"],
        [randomPhone(), "Paid"],
        [randomPhone(), "unpaid"],
      ],
    });
    const load = async (tenantId: string) => {
      const source = await loadTenantSource(t.db, tenantId, "csv");
      const batch = { id: randomUUID(), label: "today.csv" };
      const summary = await importRows(t.db, source, buildItems(sheet(), { phone: 0, status: 1 }), { mode: "ready", batch });
      return { batch, summary };
    };

    it("sends nothing until started, then one message per gap, and never twice", async () => {
      const tenantId = await business("import");
      const { batch, summary } = await load(tenantId);
      expect(summary).toMatchObject({ processed: 4, ready: 3, waiting: 1, accepted: 0 });
      expect(await all("select id from jobs where tenant_id = $1", [tenantId])).toHaveLength(0);
      expect(await waitingBatches(t.db, tenantId)).toMatchObject([{ batchId: batch.id, label: "today.csv", ready: 3, pending: 1 }]);

      expect(await startBatch(t.db, tenantId, { batchId: batch.id, gapSeconds: 45 }, "user:test")).toMatchObject({ ok: false });
      expect(await startBatch(t.db, tenantId, { batchId: batch.id, gapSeconds: 60 }, "user:test")).toEqual({ ok: true, count: 3, gapSeconds: 60 });
      const jobs = await all("select extract(epoch from run_at)::float8 as at from jobs where tenant_id = $1 order by run_at", [tenantId]);
      expect(jobs).toHaveLength(3);
      expect(jobs[1].at - jobs[0].at).toBeCloseTo(60, 3);
      expect(jobs[2].at - jobs[1].at).toBeCloseTo(60, 3);
      expect(await startBatch(t.db, tenantId, { batchId: batch.id, gapSeconds: 60 }, "user:test")).toMatchObject({ ok: true, count: 0 });

      expect(await discardBatch(t.db, tenantId, batch.id, "user:test")).toBe(1);
      expect(await waitingBatches(t.db, tenantId)).toEqual([]);
    });

    it("cannot be started while sending is off, and another business cannot start or remove it", async () => {
      const off = await business("import-off", { sending: false });
      const other = await business("import-other");
      const { batch, summary } = await load(off);
      expect(summary).toMatchObject({ ready: 3, held: 0 });
      expect(await startBatch(t.db, off, { batchId: batch.id, gapSeconds: 60 }, "user:test")).toMatchObject({ ok: false, reason: expect.stringMatching(/switched off/) });
      expect(await startBatch(t.db, other, { batchId: batch.id, gapSeconds: 60 }, "user:test")).toMatchObject({ ok: true, count: 0 });
      expect(await discardBatch(t.db, other, batch.id, "user:test")).toBe(0);
      expect(await waitingBatches(t.db, off)).toMatchObject([{ ready: 3, pending: 1 }]);
    });
  });

  describe("an event that was skipped and arrives again", () => {
    it("is processed with the newer payload, and only once", async () => {
      const tenantId = await business("redeliver");
      const row = await one("select id from tenant_sources where tenant_id = $1 and type = 'webhook'", [tenantId]);
      const source: IntakeSource = { sourceId: row.id, tenantId, fieldMapping: {}, triggerRule: {} };
      const send = (event: string) => {
        const payload = { event, event_id: "ORDER-1", phone: "919812345678" };
        return ingestEvent(t.db, source, payload, JSON.stringify(payload));
      };
      expect(await send("order.created")).toMatchObject({ outcome: "ignored" });
      expect(await send("order.paid")).toMatchObject({ outcome: "accepted" });
      expect(await send("order.paid")).toMatchObject({ outcome: "duplicate" });
      expect(await all("select id from review_requests where tenant_id = $1", [tenantId])).toHaveLength(1);
    });
  });

  describe("private feedback", () => {
    const written = async (label: string, templates: boolean) => {
      const tenantId = await business(label);
      await t.owner.query("update tenant_settings set google_place_id = $2, owner_alert_phone = '919800000001' where tenant_id = $1", [tenantId, PLACE]);
      if (templates) await t.owner.query("update tenant_whatsapp set reply_template = 'apology_tpl', resolved_template = 'resolved_tpl' where tenant_id = $1", [tenantId]);
      const request = await seedRequest(t, tenantId, { status: "sent", job: false, name: "Asha Shah" });
      expect(await submitPrivateFeedback(t.db, request.token, { note: "Waited an hour" }, { visitor: randomUUID() })).toEqual({ ok: true });
      const { client, calls } = fakeClient();
      await tick(tenantId, ESCALATION_JOB, (db, job) => escalationJob(db, job, { analyzer, client }));
      const escalationId = (await one("select id from escalations where request_id = $1", [request.requestId])).id as string;
      return { tenantId, request, escalationId, client, calls };
    };
    const feedback = (id: string) => one("select reply_text, reply_note, followup_note, resolved_at from escalations where id = $1", [id]);

    it("apologises by itself, then asks for a review once the owner marks it resolved", async () => {
      const s = await written("apology", true);
      await tick(s.tenantId, REPLY_JOB, (db, job) => customerReplyJob(db, job, { client: s.client }));
      const reply = s.calls.find((c) => c.template === "apology_tpl")!;
      expect(reply).toMatchObject({ to: s.request.phone, bodyParams: ["Asha Shah", expect.stringMatching(/flow-apology/), APOLOGY], buttonParams: [] });
      expect((await feedback(s.escalationId)).reply_text).toBe(APOLOGY);

      expect(await resolveFeedback(t.db, s.tenantId, s.escalationId, "user:test", { notify: true })).toEqual({ ok: true, followUp: "scheduled" });
      expect((await one("select status from review_requests where id = $1", [s.request.requestId])).status).toBe("resolved");
      expect((await listFeedback(t.db, s.tenantId, 1, "resolved")).rows).toMatchObject([{ followupQueued: true }]);
      expect((await listFeedback(t.db, s.tenantId, 1, "open")).rows).toEqual([]);

      await tick(s.tenantId, RESOLVED_JOB, (db, job) => resolvedFollowupJob(db, job, { client: s.client }));
      const followUp = s.calls.find((c) => c.template === "resolved_tpl")!;
      expect(followUp).toMatchObject({ to: s.request.phone, buttonParams: [s.request.token] });
      expect(followUp.bodyParams).toHaveLength(2);
      expect(await resolveFeedback(t.db, s.tenantId, s.escalationId, "user:test", { notify: true })).toEqual({ ok: true, followUp: "none" });
      expect(s.calls.filter((c) => c.template === "resolved_tpl")).toHaveLength(1);

      const detail = await requestDetail(t.db, s.tenantId, s.request.requestId);
      expect(detail?.messages.map((m) => m.kind).sort()).toEqual(["alert", "followup", "reply"]);
      expect(detail?.feedback).toMatchObject({ followupStatus: "sent", followupQueued: false });
    });

    it("says why when no template is set, and cannot be resolved or read by another business", async () => {
      const s = await written("no-template", false);
      expect((await feedback(s.escalationId)).reply_note).toMatch(/No auto-reply template/);
      expect(await all("select id from jobs where tenant_id = $1 and type = $2", [s.tenantId, REPLY_JOB])).toHaveLength(0);
      const other = await business("feedback-other");
      expect(await resolveFeedback(t.db, other, s.escalationId, "user:test", { notify: true })).toMatchObject({ ok: false });
      expect(await requestDetail(t.db, other, s.request.requestId)).toBeNull();
      expect((await feedback(s.escalationId)).resolved_at).toBeNull();
    });

    it("does not send the apology when the business has switched it off", async () => {
      const s = await written("apology-off", true);
      await t.owner.query("update tenant_settings set auto_reply = false where tenant_id = $1", [s.tenantId]);
      await tick(s.tenantId, REPLY_JOB, (db, job) => customerReplyJob(db, job, { client: s.client }));
      expect(s.calls.filter((c) => c.template === "apology_tpl")).toHaveLength(0);
      expect((await feedback(s.escalationId)).reply_note).toMatch(/switched off/);
    });
  });

  describe("the AI's one-tap messages", () => {
    it("are written once with the business's own key, and not at all when it has its own messages", async () => {
      const tenantId = await business("quick");
      await saveAi(t.db, tenantId, { enabled: true, provider: "anthropic", key: "sk-ant-api03-abcdefghijklmnop" }, "user:test");
      await saveProfile(t.db, tenantId, { businessType: "salon", services: ["Facial"] }, "user:test");
      const answer = { content: [{ type: "text", text: '{"messages": ["Too slow", "Too cold", "Too loud"]}' }] };
      const fetchImpl = vi.fn(async () => new Response(JSON.stringify(answer), { status: 200 })) as unknown as typeof fetch;

      expect(await ensureQuickMessages(t.db, tenantId, { fetchImpl })).toEqual(["Too slow", "Too cold", "Too loud"]);
      expect(await ensureQuickMessages(t.db, tenantId, { fetchImpl })).toBeNull();
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      // A different kind of business needs different messages.
      await saveProfile(t.db, tenantId, { businessType: "clinic", services: [] }, "user:test");
      expect((await one("select ai_quick from tenant_settings where tenant_id = $1", [tenantId])).ai_quick).toBeNull();
      await saveForm(t.db, tenantId, { quickMessages: ["Mine"] }, "user:test");
      expect(await ensureQuickMessages(t.db, tenantId, { fetchImpl })).toBeNull();
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });
  });

  describe.skipIf(!adminReady)("saved by the super admin", () => {
    it("changes only the business named", async () => {
      const a = await business("admin-a");
      const b = await business("admin-b");
      await saveProfile(t.adminDb!, a, { businessType: "hotel", services: ["Room stay"] }, "admin:test");
      await saveForm(t.adminDb!, a, { heading: "Only for A", autoReply: false }, "admin:test");
      expect(await one("select business_type, services, form_config, auto_reply from tenant_settings where tenant_id = $1", [a])).toMatchObject({
        business_type: "hotel",
        services: ["Room stay"],
        form_config: { heading: "Only for A" },
        auto_reply: false,
      });
      expect(await one("select business_type, services, form_config, auto_reply from tenant_settings where tenant_id = $1", [b])).toMatchObject({ business_type: "other", services: [], form_config: {}, auto_reply: true });
    });
  });
});
