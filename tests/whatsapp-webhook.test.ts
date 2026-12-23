import { createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { handleWhatsAppWebhook, isStop } from "@/lib/whatsapp/webhook";
import { dbReady, openTestDb, randomPhone, type TestDb } from "./helpers/db";
import { seedJob, seedRequest, seedTenant } from "./helpers/seed";

const SECRET = "app-secret-for-tests";
const config = { appSecret: SECRET, verifyToken: "verify-me" };

const sign = (raw: string, secret = SECRET) => `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
const status = (id: string, s: string, extra: Record<string, unknown> = {}) => ({ id, status: s, recipient_id: "919876543210", ...extra });
const envelope = (value: Record<string, unknown>) => ({ object: "whatsapp_business_account", entry: [{ id: "1", changes: [{ field: "messages", value: { messaging_product: "whatsapp", ...value } }] }] });

describe("recognising STOP", () => {
  it("matches clear requests to stop, whatever the case or punctuation", () => {
    for (const text of ["STOP", "stop", " Stop. ", "stop all", "Unsubscribe", "opt out", "OPTOUT", "quit", "do not message", "don't message"]) expect(isStop(text), text).toBe(true);
  });
  it("does not match ordinary sentences", () => {
    for (const text of ["please stop", "stop calling me", "cancel", "end", "thanks", "I will stop by tomorrow", ""]) expect(isStop(text), text).toBe(false);
  });
});

describe.skipIf(!dbReady)("WhatsApp webhook", () => {
  let t: TestDb;
  beforeAll(() => {
    t = openTestDb();
  });
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterAll(() => t.close(), 60_000);

  const post = (body: unknown, opts: { signature?: string | null; cfg?: typeof config | Partial<typeof config> } = {}) => {
    const raw = typeof body === "string" ? body : JSON.stringify(body);
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (opts.signature !== null) headers["x-hub-signature-256"] = opts.signature ?? sign(raw);
    return handleWhatsAppWebhook(new Request("http://localhost/api/whatsapp/webhook", { method: "POST", headers, body: raw }), t.db, opts.cfg ?? config);
  };
  const one = async (text: string, values: unknown[]) => (await t.owner.query(text, values)).rows[0];

  /** A tenant with one request that has already been sent to WhatsApp as message `wamid`. */
  async function sentMessage(label: string, wamid: string, messageStatus = "sent") {
    const tenantId = await seedTenant(t, label);
    const r = await seedRequest(t, tenantId, { status: "sent", job: false });
    await t.owner.query("insert into tenant_whatsapp (tenant_id, sender_mode) values ($1, 'shared') on conflict do nothing", [tenantId]);
    await t.owner.query("insert into message_sends (tenant_id, request_id, send_key, status, provider_message_id) values ($1, $2, $3, $4, $5)", [tenantId, r.requestId, `req:${r.requestId}:1`, messageStatus, wamid]);
    return { tenantId, ...r, wamid };
  }
  const msg = async (wamid: string) => one("select status, error, template_category from message_sends where provider_message_id = $1", [wamid]);
  const req = async (id: string) => (await one("select status from review_requests where id = $1", [id])).status as string;

  describe("who may call it", () => {
    it("answers Meta's one-time handshake only with the right token", async () => {
      const url = (q: string) => new Request(`http://localhost/api/whatsapp/webhook?${q}`);
      const ok = await handleWhatsAppWebhook(url("hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345"), t.db, config);
      expect(ok.status).toBe(200);
      expect(await ok.text()).toBe("12345");
      expect((await handleWhatsAppWebhook(url("hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1"), t.db, config)).status).toBe(403);
      expect((await handleWhatsAppWebhook(url("hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=1"), t.db, {})).status).toBe(403);
    });

    it("refuses an unsigned, wrongly signed or re-signed call, and changes nothing", async () => {
      const m = await sentMessage("sig", "wamid.SIG");
      const body = envelope({ statuses: [status("wamid.SIG", "delivered")] });
      expect((await post(body, { signature: null })).status).toBe(401);
      expect((await post(body, { signature: "sha256=" + "00".repeat(32) })).status).toBe(401);
      expect((await post(body, { signature: sign(JSON.stringify(body), "other-secret") })).status).toBe(401);
      expect((await post(body, { signature: "not a signature" })).status).toBe(401);
      expect((await msg(m.wamid)).status).toBe("sent");
    });

    it("refuses everything when the app secret is not configured", async () => {
      const m = await sentMessage("nosecret", "wamid.NOSEC");
      expect((await post(envelope({ statuses: [status(m.wamid, "delivered")] }), { cfg: {} })).status).toBe(503);
      expect((await msg(m.wamid)).status).toBe("sent");
    });

    it("accepts a signed notice it does not understand, without retrying", async () => {
      expect((await post({ object: "whatsapp_business_account", entry: "nonsense" })).status).toBe(200);
      expect((await post("not json at all")).status).toBe(200);
    });
  });

  describe("delivery status", () => {
    it("moves a message forward: sent, delivered, read", async () => {
      const m = await sentMessage("forward", "wamid.FWD");
      await post(envelope({ statuses: [status(m.wamid, "delivered")] }));
      expect((await msg(m.wamid)).status).toBe("delivered");
      await post(envelope({ statuses: [status(m.wamid, "read")] }));
      expect((await msg(m.wamid)).status).toBe("read");
    });

    it("never moves it backwards when updates arrive late or twice", async () => {
      const m = await sentMessage("late", "wamid.LATE");
      await post(envelope({ statuses: [status(m.wamid, "read"), status(m.wamid, "delivered"), status(m.wamid, "sent")] }));
      expect((await msg(m.wamid)).status).toBe("read");
      // And in a later delivery of the same notices.
      await post(envelope({ statuses: [status(m.wamid, "sent")] }));
      await post(envelope({ statuses: [status(m.wamid, "delivered")] }));
      expect((await msg(m.wamid)).status).toBe("read");
    });

    it("records a failure with Meta's code, and marks the request failed", async () => {
      const m = await sentMessage("failed", "wamid.FAIL");
      await post(envelope({ statuses: [status(m.wamid, "failed", { errors: [{ code: 131026, title: "Message undeliverable" }] })] }));
      const row = await msg(m.wamid);
      expect(row.status).toBe("failed");
      expect(row.error).toContain("131026");
      expect(await req(m.requestId)).toBe("failed");
    });

    it("does not let a late 'failed' undo a message that was delivered", async () => {
      const m = await sentMessage("delivered-first", "wamid.DF", "delivered");
      await post(envelope({ statuses: [status(m.wamid, "failed", { errors: [{ code: 1 }] })] }));
      expect((await msg(m.wamid)).status).toBe("delivered");
      expect(await req(m.requestId)).toBe("sent");
    });

    it("corrects a message wrongly shown as failed once WhatsApp reports it delivered", async () => {
      const m = await sentMessage("failed-then-delivered", "wamid.FTD", "failed");
      await post(envelope({ statuses: [status(m.wamid, "delivered")] }));
      expect((await msg(m.wamid)).status).toBe("delivered");
    });

    it("ignores a message id it does not know, and still handles the rest of the batch", async () => {
      const m = await sentMessage("batch", "wamid.BATCH");
      const res = await post(envelope({ statuses: [status("wamid.NOT-OURS", "delivered"), status(m.wamid, "delivered")] }));
      expect(res.status).toBe(200);
      expect((await msg(m.wamid)).status).toBe("delivered");
    });

    it("applies each update to its own business", async () => {
      const a = await sentMessage("iso-a", "wamid.ISOA");
      const b = await sentMessage("iso-b", "wamid.ISOB");
      await post(envelope({ statuses: [status(a.wamid, "read")] }));
      expect((await msg(a.wamid)).status).toBe("read");
      expect((await msg(b.wamid)).status).toBe("sent");
    });

    it("does not touch the request status for delivered or read", async () => {
      const m = await sentMessage("req-status", "wamid.RS");
      await post(envelope({ statuses: [status(m.wamid, "delivered")] }));
      expect(await req(m.requestId)).toBe("sent");
    });
  });

  describe("the template category", () => {
    const priced = (id: string, category: string) => status(id, "delivered", { pricing: { category, billable: true, pricing_model: "PMP" } });

    it("remembers the first category quietly, and keeps it on the message", async () => {
      const m = await sentMessage("cat-first", "wamid.CAT1");
      await post(envelope({ statuses: [priced(m.wamid, "utility")] }));
      expect((await msg(m.wamid)).template_category).toBe("utility");
      expect((await one("select template_category from tenant_whatsapp where tenant_id = $1", [m.tenantId])).template_category).toBe("utility");
      expect(Number((await one("select count(*)::int as n from audit_log where tenant_id = $1 and action = 'template.category_changed'", [m.tenantId])).n)).toBe(0);
    });

    it("writes an audit entry when Meta changes the category, because that changes the price", async () => {
      const m = await sentMessage("cat-change", "wamid.CAT2");
      await post(envelope({ statuses: [priced(m.wamid, "utility")] }));
      const second = await sentMessage("cat-change-2", "wamid.CAT3");
      await t.owner.query("update tenant_whatsapp set template_category = 'utility' where tenant_id = $1", [second.tenantId]);
      await post(envelope({ statuses: [priced(second.wamid, "marketing")] }));
      const entry = await one("select after from audit_log where tenant_id = $1 and action = 'template.category_changed'", [second.tenantId]);
      expect(entry.after).toEqual({ from: "utility", to: "marketing" });
      expect((await one("select template_category from tenant_whatsapp where tenant_id = $1", [second.tenantId])).template_category).toBe("marketing");
    });
  });

  describe("STOP", () => {
    const stop = (phone: string, body = "STOP") => post(envelope({ messages: [{ from: phone, id: "wamid.IN", type: "text", text: { body } }] }));
    const suppressed = async (tenantId: string, phone: string) => Number((await one("select count(*)::int as n from suppressions where tenant_id = $1 and phone = $2", [tenantId, phone])).n);

    it("adds the number to the STOP list of every business that has it, and cancels what is waiting", async () => {
      const phone = randomPhone();
      const a = await seedTenant(t, "stop-a");
      const b = await seedTenant(t, "stop-b");
      const other = await seedTenant(t, "stop-other");
      const waitingA = await seedRequest(t, a, { phone });
      const heldB = await seedRequest(t, b, { phone, status: "held", job: false });
      await seedJob(t, b, heldB.requestId);
      const sentA = await seedRequest(t, a, { phone: randomPhone(), status: "sent", job: false });
      const bystander = await seedRequest(t, other, { phone: randomPhone() });

      expect((await stop(phone)).status).toBe(200);

      expect(await suppressed(a, phone)).toBe(1);
      expect(await suppressed(b, phone)).toBe(1);
      expect(await suppressed(other, phone)).toBe(0);
      expect(await req(waitingA.requestId)).toBe("cancelled");
      expect(await req(heldB.requestId)).toBe("cancelled");
      expect(await req(sentA.requestId)).toBe("sent");
      expect(await req(bystander.requestId)).toBe("scheduled");
      expect(Number((await one("select count(*)::int as n from jobs where tenant_id in ($1, $2) and payload->>'requestId' = any($3)", [a, b, [waitingA.requestId, heldB.requestId]])).n)).toBe(0);
      expect(Number((await one("select count(*)::int as n from jobs where tenant_id = $1", [other])).n)).toBe(1);
    });

    it("keeps the phone number out of the audit log", async () => {
      const phone = randomPhone();
      const a = await seedTenant(t, "stop-audit");
      await seedRequest(t, a, { phone });
      await stop(phone);
      const rows = (await t.owner.query("select action, after from audit_log where tenant_id = $1", [a])).rows;
      expect(rows.some((r) => r.action === "customer.stop")).toBe(true);
      expect(JSON.stringify(rows)).not.toContain(phone);
    });

    it("is safe to receive twice", async () => {
      const phone = randomPhone();
      const a = await seedTenant(t, "stop-twice");
      await seedRequest(t, a, { phone });
      await stop(phone);
      expect((await stop(phone, "stop")).status).toBe(200);
      expect(await suppressed(a, phone)).toBe(1);
    });

    it("ignores ordinary messages, and numbers it does not know", async () => {
      const phone = randomPhone();
      const a = await seedTenant(t, "stop-no");
      const waiting = await seedRequest(t, a, { phone });
      await stop(phone, "thanks, see you soon");
      await stop(phone, "please stop");
      expect(await suppressed(a, phone)).toBe(0);
      expect(await req(waiting.requestId)).toBe("scheduled");
      expect((await stop(randomPhone())).status).toBe(200);
      expect((await stop("not-a-phone")).status).toBe(200);
    });
  });
});
