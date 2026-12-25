import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ruleBasedAnalysis, type Analyzer } from "@/lib/ai/analysis";
import { escalationJob, submitPrivateFeedback, type EscalationDeps } from "@/lib/escalation";
import { analyzerFromConfig, type AiConfig } from "@/lib/ai/config";
import { saveAi } from "@/lib/business-settings";
import { ESCALATION_JOB } from "@/lib/jobs/names";
import { runTick, type JobHandler } from "@/lib/jobs/tick";
import { googleReviewUrl, loadLink } from "@/lib/links";
import type { SendResult, TemplateMessage, WhatsAppClient } from "@/lib/whatsapp/client";
import { dbReady, newToken, openTestDb, type TestDb } from "./helpers/db";
import { seedRequest, seedTenant } from "./helpers/seed";
import type { Db } from "@/lib/db/tenant";

// Phase 6 against the real database as app_user: the review link, the private form, and the owner alert. WhatsApp and
// the AI are fakes, so nothing leaves this machine.

const holder = vi.hoisted(() => ({ db: undefined as unknown as Db }));
vi.mock("@/lib/db/app", () => ({ getAppDb: () => holder.db }));

const PLACE = "ChIJk-6QF66bXjkRJhE1lPArl4U";
const master = randomBytes(32);

function fakeClient(script: SendResult | SendResult[] = { kind: "sent", messageId: "wamid.ALERT" }) {
  const calls: TemplateMessage[] = [];
  let i = 0;
  const client: WhatsAppClient = {
    async sendTemplate(message) {
      calls.push(message);
      return Array.isArray(script) ? script[Math.min(i++, script.length - 1)] : script;
    },
  };
  return { client, calls };
}
const fakeAnalyzer = (): Analyzer & { calls: number } => {
  const a = {
    calls: 0,
    async analyze(input: Parameters<Analyzer["analyze"]>[0]) {
      a.calls++;
      return { summary: "Waited too long.", urgency: "medium" as const, suggestedReply: "Sorry about the wait.", source: "ai" as const, model: "fake-model", ...(input ? {} : {}) };
    },
  };
  return a;
};

describe.skipIf(!dbReady)("phase 6: links, private feedback and the owner alert", () => {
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
    holder.db = t.db;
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
  const status = (id: string) => one("select status from review_requests where id = $1", [id]).then((r) => r.status as string);
  const setup = async (label: string, opts: { place?: string | null; ownerPhone?: string | null; request?: string } = {}) => {
    const tenantId = await seedTenant(t, label);
    const place = opts.place === undefined ? PLACE : opts.place;
    await t.owner.query("update tenant_settings set google_place_id = $2, owner_alert_phone = $3 where tenant_id = $1", [tenantId, place, opts.ownerPhone === undefined ? "919811122233" : opts.ownerPhone]);
    const req = await seedRequest(t, tenantId, { status: opts.request ?? "sent", job: false });
    return { tenantId, ...req };
  };
  const visitor = () => `v-${randomBytes(6).toString("hex")}`;

  describe("the review link /r/<token>", () => {
    const get = async (token: string, headers: Record<string, string> = {}, method: "GET" | "HEAD" = "GET") => {
      const route = await import("@/app/r/[token]/route");
      const request = new Request(`http://localhost/r/${token}`, { method, headers: { "x-forwarded-for": `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`, ...headers } });
      return (method === "HEAD" ? route.HEAD : route.GET)(request, { params: Promise.resolve({ token }) });
    };

    it("sends the customer to Google's review form for the business's Place ID, and notes the open", async () => {
      const s = await setup("r-open");
      const res = await get(s.token, { "user-agent": "Mozilla/5.0 (iPhone)" });
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe(`https://search.google.com/local/writereview?placeid=${PLACE}`);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      expect(await status(s.requestId)).toBe("link_opened");
      expect((await one("select count(*)::int as n from link_events where request_id = $1", [s.requestId])).n).toBe(1);
    });

    it("never moves an escalated request back, and counts each human open", async () => {
      const s = await setup("r-esc", { request: "escalated" });
      await get(s.token, { "user-agent": "Mozilla/5.0" });
      await get(s.token, { "user-agent": "Mozilla/5.0" });
      expect(await status(s.requestId)).toBe("escalated");
      expect((await one("select count(*)::int as n from link_events where request_id = $1", [s.requestId])).n).toBe(2);
    });

    it("sends bots and HEAD requests on without counting them", async () => {
      const s = await setup("r-bot");
      expect((await get(s.token, { "user-agent": "WhatsApp/2.23 facebookexternalhit/1.1" })).status).toBe(302);
      expect((await get(s.token, { "user-agent": "Mozilla/5.0" }, "HEAD")).status).toBe(302);
      expect((await one("select count(*)::int as n from link_events where request_id = $1", [s.requestId])).n).toBe(0);
      expect(await status(s.requestId)).toBe("sent");
    });

    it("answers 404 for an unknown or malformed token and 503 when the business has no Place ID", async () => {
      expect((await get(newToken())).status).toBe(404);
      expect((await get("short")).status).toBe(404);
      expect((await get("../../etc/passwd-padding-padding")).status).toBe(404);
      const s = await setup("r-noplace", { place: null });
      expect((await get(s.token)).status).toBe(503);
      expect(await status(s.requestId)).toBe("sent");
    });

    it("does not follow a link for a paused business", async () => {
      const s = await setup("r-paused");
      await t.owner.query("update tenants set status = 'paused' where id = $1", [s.tenantId]);
      expect((await get(s.token)).status).toBe(404);
    });

    it("only builds a Google URL from something that looks like a Place ID", () => {
      expect(googleReviewUrl(PLACE)).toBe(`https://search.google.com/local/writereview?placeid=${PLACE}`);
      for (const bad of [null, "", "short", "has space in it here", "a/b/c/d/e/f/g/h/i/j", "javascript:alert(1)", "x".repeat(300)]) expect(googleReviewUrl(bad)).toBeNull();
    });
  });

  describe("private feedback", () => {
    it("saves the feedback, escalates the request and schedules one alert job", async () => {
      const s = await setup("p-ok");
      const out = await submitPrivateFeedback(t.db, s.token, { note: "  Waited an hour  " }, { visitor: visitor() });
      expect(out).toEqual({ ok: true });
      expect(await status(s.requestId)).toBe("escalated");
      const esc = await one("select note, ai_source from escalations where request_id = $1", [s.requestId]);
      expect(esc.note).toBe("Waited an hour");
      expect(esc.ai_source).toBeNull();
      expect((await one("select count(*)::int as n from jobs where tenant_id = $1 and type = $2", [s.tenantId, ESCALATION_JOB])).n).toBe(1);
      expect((await t.owner.query("select action from audit_log where tenant_id = $1", [s.tenantId])).rows.map((r) => r.action)).toContain("feedback.submitted");
    });

    it("is idempotent: submitting twice, even at the same moment, makes one escalation and one job", async () => {
      const s = await setup("p-twice");
      const results = await Promise.all([1, 2, 3].map(() => submitPrivateFeedback(t.db, s.token, { note: "Overcharged" }, { visitor: visitor() })));
      expect(results.every((r) => r.ok)).toBe(true);
      expect((await one("select count(*)::int as n from escalations where request_id = $1", [s.requestId])).n).toBe(1);
      expect((await one("select count(*)::int as n from jobs where tenant_id = $1 and type = $2", [s.tenantId, ESCALATION_JOB])).n).toBe(1);
    });

    it("needs a topic or a note, and rejects an unknown or not-yet-sent link", async () => {
      const s = await setup("p-bad");
      expect(await submitPrivateFeedback(t.db, s.token, { note: "  " }, { visitor: visitor() })).toMatchObject({ ok: false, status: 400 });
      expect(await submitPrivateFeedback(t.db, s.token, { note: "" }, { visitor: visitor() })).toMatchObject({ ok: false, status: 400 });
      expect(await submitPrivateFeedback(t.db, newToken(), { note: "Overcharged" }, { visitor: visitor() })).toMatchObject({ ok: false, status: 404 });
      const early = await setup("p-early", { request: "scheduled" });
      expect(await submitPrivateFeedback(t.db, early.token, { note: "Overcharged" }, { visitor: visitor() })).toMatchObject({ ok: false, status: 409 });
      expect((await one("select count(*)::int as n from escalations where tenant_id in ($1, $2)", [s.tenantId, early.tenantId])).n).toBe(0);
    });

    it("pretends to accept a bot's form (honeypot filled) and stores nothing", async () => {
      const s = await setup("p-bot");
      expect(await submitPrivateFeedback(t.db, s.token, { note: "Overcharged", website: "http://spam" }, { visitor: visitor() })).toEqual({ ok: true });
      expect((await one("select count(*)::int as n from escalations where request_id = $1", [s.requestId])).n).toBe(0);
      expect(await status(s.requestId)).toBe("sent");
    });

    it("rate-limits one visitor", async () => {
      const s = await setup("p-limit");
      const v = visitor();
      let last: Awaited<ReturnType<typeof submitPrivateFeedback>> = { ok: true };
      for (let i = 0; i < 11; i++) last = await submitPrivateFeedback(t.db, s.token, { note: "" }, { visitor: v, visitorWindowSeconds: 86_400 });
      expect(last).toMatchObject({ ok: false, status: 429 });
    });

    it("cannot reach another business's request with a token that is not theirs", async () => {
      const a = await setup("p-iso-a");
      const b = await setup("p-iso-b");
      await submitPrivateFeedback(t.db, a.token, { note: "Overcharged" }, { visitor: visitor() });
      expect(await status(b.requestId)).toBe("sent");
      expect(await loadLink(t.db, a.token).then((l) => l?.tenantId)).toBe(a.tenantId);
      expect(await loadLink(t.db, b.token).then((l) => l?.tenantId)).toBe(b.tenantId);
    });

    it("works through the form route: redirects with a thank-you, and an error for an empty form", async () => {
      const s = await setup("p-route");
      const { POST } = await import("@/app/api/p/[token]/route");
      const form = (body: string) => new Request(`http://localhost/api/p/${s.token}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": "10.7.7.7" }, body });
      const ctx = { params: Promise.resolve({ token: s.token }) };
      const empty = await POST(form("note="), ctx);
      expect(empty.status).toBe(303);
      expect(empty.headers.get("location")).toContain("error=");
      const ok = await POST(form("note=Overcharged&website="), ctx);
      expect(ok.headers.get("location")).toBe(`/p/${s.token}?done=1`);
      expect((await one("select note from escalations where request_id = $1", [s.requestId])).note).toBe("Overcharged");
      const big = await POST(new Request(`http://localhost/api/p/${s.token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: "x".repeat(20_000) }) }), ctx);
      expect(big.status).toBe(413);
    });
  });

  describe("the owner alert job", () => {
    const submit = async (label: string, opts: Parameters<typeof setup>[1] = {}) => {
      const s = await setup(label, opts);
      await submitPrivateFeedback(t.db, s.token, { note: "Waited an hour" }, { visitor: visitor() });
      const esc = await one("select id from escalations where request_id = $1", [s.requestId]);
      return { ...s, escalationId: esc.id as string };
    };
    const tick = async (tenantId: string, deps: EscalationDeps) => {
      // The job is scheduled with this machine's clock and claimed with the database's. If this machine's clock runs ahead,
      // "now" is not yet due when the tick asks, so make this business's jobs due before ticking.
      await t.owner.query("update jobs set run_at = least(run_at, now() - interval '1 second') where tenant_id = $1 and status = 'pending'", [tenantId]);
      const handler: JobHandler = (db, job) => (job.tenantId === tenantId ? escalationJob(db, job, deps) : Promise.resolve({ kind: "retry" as const, error: "not this test", delaySeconds: 3600 }));
      return runTick(t.db, { handlers: { [ESCALATION_JOB]: handler }, batch: 20 });
    };
    const row = (id: string) => one("select ai_summary, urgency, suggested_reply, ai_source, owner_alert_status from escalations where id = $1", [id]);

    it("writes the summary once and sends the owner one WhatsApp alert with it", async () => {
      const s = await submit("a-ok");
      const analyzer = fakeAnalyzer();
      const { client, calls } = fakeClient();
      await tick(s.tenantId, { analyzer, client });
      const e = await row(s.escalationId);
      expect(e).toMatchObject({ ai_summary: "Waited too long.", urgency: "medium", ai_source: "fake-model", owner_alert_status: "sent" });
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ to: "919811122233", template: "owner_alert_tpl", buttonParams: [] });
      expect(calls[0].bodyParams[0]).toBe("Asha Shah");
      expect(calls[0].bodyParams).toContain("Waited too long.");
      expect(analyzer.calls).toBe(1);
      expect((await one("select status, provider_message_id from message_sends where request_id = $1 and send_key like 'alert:%'", [s.requestId])).provider_message_id).toBe("wamid.ALERT");
    });

    describe("each business's own AI settings", () => {
      const capture = () => {
        const seen: AiConfig[] = [];
        const makeAnalyzer = (config: AiConfig): Analyzer => {
          seen.push(config);
          return fakeAnalyzer();
        };
        return { seen, makeAnalyzer };
      };
      const OWN_KEY = "AIzaSyOwnKeyForThisBusiness000000000";

      it("uses the business's own AI service and key, and logs the read", async () => {
        const s = await submit("ai-own");
        expect(await saveAi(t.db, s.tenantId, { enabled: true, provider: "anthropic", key: OWN_KEY, model: "my-model" }, "user:test")).toEqual({ ok: true });
        const stored = await one("select ai_key_enc from tenant_settings where tenant_id = $1", [s.tenantId]);
        expect(stored.ai_key_enc).toMatch(/^v1\./);
        expect(stored.ai_key_enc).not.toContain(OWN_KEY);
        const { seen, makeAnalyzer } = capture();
        await tick(s.tenantId, { makeAnalyzer, client: fakeClient().client });
        expect(seen).toHaveLength(1);
        expect(seen[0]).toMatchObject({ enabled: true, provider: "anthropic", apiKey: OWN_KEY, model: "my-model", via: "own" });
        expect((await one("select count(*)::int as n from secret_access_log where tenant_id = $1 and field = 'ai_api_key'", [s.tenantId])).n).toBe(1);
        // The audit line says a key changed, never what it was.
        const audit = await one("select after from audit_log where tenant_id = $1 and action = 'ai.updated'", [s.tenantId]);
        expect(JSON.stringify(audit.after)).not.toContain(OWN_KEY);
        expect(audit.after).toMatchObject({ keyChanged: true });
      });

      it("falls back to the platform's key when the business has none of its own", async () => {
        const s = await submit("ai-platform");
        const { seen, makeAnalyzer } = capture();
        await tick(s.tenantId, { makeAnalyzer, client: fakeClient().client });
        expect(seen[0].enabled).toBe(true);
        expect(seen[0].apiKey).not.toBe(OWN_KEY);
        expect(["platform", "none"]).toContain(seen[0].via);
      });

      it("uses the plain summary when AI is switched off for the business, and still alerts the owner", async () => {
        const s = await submit("ai-off");
        await saveAi(t.db, s.tenantId, { enabled: false }, "user:test");
        const { client, calls } = fakeClient();
        await tick(s.tenantId, { makeAnalyzer: analyzerFromConfig, client });
        expect(await row(s.escalationId)).toMatchObject({ ai_source: "rule-based", owner_alert_status: "sent" });
        expect(calls).toHaveLength(1);
      });

      it("removes the key on request and rejects a malformed one", async () => {
        const s = await submit("ai-remove");
        await saveAi(t.db, s.tenantId, { enabled: true, key: OWN_KEY }, "user:test");
        expect(await saveAi(t.db, s.tenantId, { enabled: true, key: "short key with spaces" }, "user:test")).toMatchObject({ ok: false });
        expect(await saveAi(t.db, s.tenantId, { enabled: true, removeKey: true }, "user:test")).toEqual({ ok: true });
        expect((await one("select ai_key_enc from tenant_settings where tenant_id = $1", [s.tenantId])).ai_key_enc).toBeNull();
      });

      it("one business's key never decrypts for another", async () => {
        const a = await submit("ai-iso-a");
        const b = await submit("ai-iso-b");
        await saveAi(t.db, a.tenantId, { enabled: true, key: OWN_KEY }, "user:test");
        const enc = (await one("select ai_key_enc from tenant_settings where tenant_id = $1", [a.tenantId])).ai_key_enc as string;
        await t.owner.query("update tenant_settings set ai_key_enc = $1, ai_provider = 'gemini' where tenant_id = $2", [enc, b.tenantId]);
        const { seen, makeAnalyzer } = capture();
        await tick(b.tenantId, { makeAnalyzer, client: fakeClient().client });
        expect(seen[0].apiKey).not.toBe(OWN_KEY);
        expect(seen[0].via).not.toBe("own");
      });
    });

    it("tells the owner who it was by the end of the number when the sender gave no name", async () => {
      const s = await submit("a-noname");
      await t.owner.query("update customers set name = 'there' where id = $1", [s.customerId]);
      const { client, calls } = fakeClient();
      await tick(s.tenantId, { analyzer: fakeAnalyzer(), client });
      expect(calls[0].bodyParams[0]).toBe(`Customer ending ${s.phone.slice(-4)}`);
    });

    it("never sends the alert twice, however often the job runs", async () => {
      const s = await submit("a-twice");
      const { client, calls } = fakeClient();
      await tick(s.tenantId, { analyzer: fakeAnalyzer(), client });
      await t.owner.query("update jobs set status = 'pending', run_at = now() - interval '1 minute' where tenant_id = $1", [s.tenantId]);
      await tick(s.tenantId, { analyzer: fakeAnalyzer(), client });
      expect(calls).toHaveLength(1);
    });

    it("uses the rule-based summary when the AI throws, and still alerts the owner", async () => {
      const s = await submit("a-ai-down");
      const analyzer: Analyzer = { analyze: async (input) => ruleBasedAnalysis(input, "AI down") };
      const { client, calls } = fakeClient();
      await tick(s.tenantId, { analyzer, client });
      expect(await row(s.escalationId)).toMatchObject({ ai_source: "rule-based", owner_alert_status: "sent" });
      expect(calls).toHaveLength(1);
      const throwing: Analyzer = { analyze: async () => Promise.reject(new Error("boom")) };
      const s2 = await submit("a-ai-throws");
      await tick(s2.tenantId, { analyzer: throwing, client: fakeClient().client });
      expect(await row(s2.escalationId)).toMatchObject({ ai_source: "rule-based", owner_alert_status: "sent" });
    });

    it("keeps the feedback and marks the alert not configured when there is no owner number", async () => {
      const s = await submit("a-nophone", { ownerPhone: null });
      const { client, calls } = fakeClient();
      await tick(s.tenantId, { analyzer: fakeAnalyzer(), client });
      expect(await row(s.escalationId)).toMatchObject({ owner_alert_status: "not_configured", ai_source: "fake-model" });
      expect(calls).toHaveLength(0);
    });

    it("retries a temporary WhatsApp failure and then sends once", async () => {
      const s = await submit("a-retry");
      const { client, calls } = fakeClient([{ kind: "rejected", retryable: true, message: "rate limited" }, { kind: "sent", messageId: "wamid.R2" }]);
      await tick(s.tenantId, { analyzer: fakeAnalyzer(), client });
      expect(await row(s.escalationId)).toMatchObject({ owner_alert_status: null });
      await t.owner.query("update jobs set run_at = now() - interval '1 minute' where tenant_id = $1", [s.tenantId]);
      await tick(s.tenantId, { analyzer: fakeAnalyzer(), client });
      expect(calls).toHaveLength(2);
      expect(await row(s.escalationId)).toMatchObject({ owner_alert_status: "sent" });
    });

    it("marks a permanent failure failed, and an unclear outcome unknown, and does not resend either", async () => {
      const f = await submit("a-fail");
      const failing = fakeClient({ kind: "rejected", retryable: false, message: "bad number" });
      await tick(f.tenantId, { analyzer: fakeAnalyzer(), client: failing.client });
      expect(await row(f.escalationId)).toMatchObject({ owner_alert_status: "failed" });

      const u = await submit("a-unknown");
      const unclear = fakeClient({ kind: "unknown", message: "timeout" });
      await tick(u.tenantId, { analyzer: fakeAnalyzer(), client: unclear.client });
      expect(await row(u.escalationId)).toMatchObject({ owner_alert_status: "unknown" });
      await t.owner.query("update jobs set status = 'pending', run_at = now() - interval '1 minute' where tenant_id = $1", [u.tenantId]);
      await tick(u.tenantId, { analyzer: fakeAnalyzer(), client: unclear.client });
      expect(unclear.calls).toHaveLength(1);
    });
  });
});
