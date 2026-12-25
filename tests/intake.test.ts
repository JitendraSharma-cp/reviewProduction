import "dotenv/config";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createPool } from "@/lib/db/client";
import { createAppDb, type Db } from "@/lib/db/tenant";
import { newSourceCredentials } from "@/lib/intake/credentials";
import { handleWebhook } from "@/lib/intake/handler";
import { replayEvent, type IntakeSource } from "@/lib/intake/pipeline";

// The webhook end to end: a real Request goes through handleWebhook into the real database, connected as app_user.
// Skips locally without a database; CI sets REQUIRE_DB=1 so a missing database fails the build.

const ownerUrl = process.env.DATABASE_URL_DIRECT;
const appUrl = process.env.APP_DATABASE_URL;
const ready = Boolean(ownerUrl && appUrl);
if (!ready && process.env.REQUIRE_DB) throw new Error("REQUIRE_DB is set but DATABASE_URL_DIRECT / APP_DATABASE_URL are missing");

describe.skipIf(!ready)("webhook intake", () => {
  let owner: Pool;
  let appPool: Pool;
  let db: Db;
  const tenantIds: string[] = [];

  interface Seeded {
    tenantId: string;
    sourceId: string;
    key: string;
    secret: string;
  }

  async function seedTenant(label: string, opts: { sending?: boolean; delay?: number } = {}): Promise<Seeded> {
    const creds = newSourceCredentials();
    const tenant = (await owner.query("insert into tenants (name) values ($1) returning id", [`intake-test ${label} ${Date.now()}`])).rows[0].id as string;
    tenantIds.push(tenant);
    await owner.query("insert into tenant_settings (tenant_id, sending_enabled, send_delay_seconds) values ($1, $2, $3::int * 60)", [tenant, opts.sending ?? false, opts.delay ?? 120]);
    const source = (
      await owner.query("insert into tenant_sources (tenant_id, type, name, public_key, secret_hash) values ($1, 'webhook', 'PMS', $2, $3) returning id", [tenant, creds.publicKey, creds.secretHash])
    ).rows[0].id as string;
    return { tenantId: tenant, sourceId: source, key: creds.publicKey, secret: creds.secret };
  }

  const post = (s: Seeded, body: unknown, headers: Record<string, string> = {}, key = s.key) =>
    handleWebhook(
      new Request(`http://localhost/api/w/${key}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-webhook-secret": s.secret, ...headers },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
      key,
      db
    );

  const paid = (id: string, extra: Record<string, unknown> = {}) => ({
    event: "invoice.paid",
    event_id: id,
    client_name: "Ananya Desai",
    whatsapp_number: "919876543210",
    project_name: "Custom Shopify Store",
    timestamp: "2026-12-21T10:42:00Z",
    ...extra,
  });

  const one = async (text: string, values: unknown[]) => (await owner.query(text, values)).rows[0];
  const count = async (table: string, tenantId: string) => Number((await owner.query(`select count(*)::int as n from ${table} where tenant_id = $1`, [tenantId])).rows[0].n);

  beforeAll(async () => {
    owner = createPool(ownerUrl!, { max: 2 });
    appPool = createPool(appUrl!, { max: 4 });
    db = createAppDb(appPool);
  }, 60_000);

  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterAll(async () => {
    if (owner && tenantIds.length) await owner.query("delete from tenants where id = any($1)", [tenantIds]);
    await owner?.end();
    await appPool?.end();
  }, 60_000);

  describe("who is allowed in", () => {
    it("answers 404 for a key that does not exist", async () => {
      const t = await seedTenant("nokey");
      expect((await post(t, paid("A-1"), {}, "x".repeat(32))).status).toBe(404);
    });

    it("answers 404 for a switched-off source and for a paused tenant, revealing nothing", async () => {
      const t = await seedTenant("off");
      await owner.query("update tenant_sources set enabled = false where id = $1", [t.sourceId]);
      expect((await post(t, paid("A-1"))).status).toBe(404);
      await owner.query("update tenant_sources set enabled = true where id = $1", [t.sourceId]);
      await owner.query("update tenants set status = 'paused' where id = $1", [t.tenantId]);
      expect((await post(t, paid("A-1"))).status).toBe(404);
      expect(await count("inbox_events", t.tenantId)).toBe(0);
    });

    it("answers 401 for a missing or wrong secret, and stores nothing", async () => {
      const t = await seedTenant("auth");
      expect((await post(t, paid("A-1"), { "x-webhook-secret": "" })).status).toBe(401);
      expect((await post(t, paid("A-1"), { "x-webhook-secret": "wrong" })).status).toBe(401);
      expect(await count("inbox_events", t.tenantId)).toBe(0);
    });

    it("accepts the secret as a bearer token too", async () => {
      const t = await seedTenant("bearer");
      const res = await post(t, paid("B-1"), { "x-webhook-secret": "", authorization: `Bearer ${t.secret}` });
      expect(res.status).toBe(200);
    });

    it("accepts nothing for a source that has no secret", async () => {
      const t = await seedTenant("nosecret");
      await owner.query("update tenant_sources set secret_hash = null where id = $1", [t.sourceId]);
      expect((await post(t, paid("A-1"))).status).toBe(401);
    });

    it("does not accept the secret from the URL", async () => {
      const t = await seedTenant("query");
      const res = await handleWebhook(new Request(`http://localhost/api/w/${t.key}?secret=${t.secret}`, { method: "POST", body: JSON.stringify(paid("Q-1")) }), t.key, db);
      expect(res.status).toBe(401);
    });

    it("never echoes the secret back", async () => {
      const t = await seedTenant("echo");
      const text = await (await post(t, paid("E-1"))).text();
      expect(text).not.toContain(t.secret);
    });
  });

  describe("what it does with the body", () => {
    it("answers 400 for a body that is not JSON, and 413 for one that is too large", async () => {
      const t = await seedTenant("body");
      expect((await post(t, "{not json")).status).toBe(400);
      const big = await post(t, "{}", { "content-length": String(300 * 1024) });
      expect(big.status).toBe(413);
      expect(await count("inbox_events", t.tenantId)).toBe(0);
    });

    it("saves the raw event and, with sending off, holds the request instead of scheduling it", async () => {
      const t = await seedTenant("held", { sending: false, delay: 120 });
      const before = Date.now();
      const res = await post(t, paid("INV-1"));
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, status: "held" });

      const event = await one("select status, raw_payload, processed_at from inbox_events where tenant_id = $1", [t.tenantId]);
      expect(event.status).toBe("processed");
      expect(event.raw_payload.event_id).toBe("INV-1");
      expect(event.processed_at).not.toBeNull();

      const customer = await one("select name, phone from customers where tenant_id = $1", [t.tenantId]);
      expect(customer).toEqual({ name: "Ananya Desai", phone: "919876543210" });

      const request = await one("select status, service_label, run_at, link_token, inbox_event_id from review_requests where tenant_id = $1", [t.tenantId]);
      expect(request.status).toBe("held");
      expect(request.service_label).toBe("Custom Shopify Store");
      expect(request.link_token.length).toBeGreaterThanOrEqual(22);
      expect(new Date(request.run_at).getTime()).toBeGreaterThanOrEqual(before + 119 * 60_000);
    });

    it("schedules the request when the tenant has sending on, after the tenant's delay", async () => {
      const t = await seedTenant("live", { sending: true, delay: 30 });
      const before = Date.now();
      expect(await (await post(t, paid("INV-1"))).json()).toMatchObject({ status: "accepted" });
      const request = await one("select status, run_at from review_requests where tenant_id = $1", [t.tenantId]);
      expect(request.status).toBe("scheduled");
      const runAt = new Date(request.run_at).getTime();
      expect(runAt).toBeGreaterThanOrEqual(before + 29 * 60_000);
      expect(runAt).toBeLessThan(before + 31 * 60_000);
    });

    it("keeps one customer per phone and updates the name", async () => {
      const t = await seedTenant("upsert");
      await post(t, paid("U-1", { client_name: "Ananya" }));
      await post(t, paid("U-2", { client_name: "Ananya Desai" }));
      const rows = (await owner.query("select name from customers where tenant_id = $1", [t.tenantId])).rows;
      expect(rows).toEqual([{ name: "Ananya Desai" }]);
      expect(await count("review_requests", t.tenantId)).toBe(2);
    });

    it("reads other number formats and nested, camelCase payloads", async () => {
      const t = await seedTenant("shapes");
      const res = await post(t, { data: { invoiceId: "N-1", status: "Paid", client: { name: "Rohan Mehta", phone: "91 98765 43211" }, projectName: "Site" } });
      expect(res.status).toBe(200);
      expect((await one("select phone from customers where tenant_id = $1", [t.tenantId])).phone).toBe("919876543211");
    });

    it("uses the source's field mapping", async () => {
      const t = await seedTenant("mapping");
      await owner.query(`update tenant_sources set field_mapping = '{"externalId":"ref","name":"guest.who","phone":"guest.mobile"}' where id = $1`, [t.sourceId]);
      const res = await post(t, { event: "paid", ref: "R-1", guest: { who: "Meera", mobile: "919876543212" } });
      expect(res.status).toBe(200);
      expect(await one("select name, phone from customers where tenant_id = $1", [t.tenantId])).toEqual({ name: "Meera", phone: "919876543212" });
      expect((await one("select external_id from inbox_events where tenant_id = $1", [t.tenantId])).external_id).toBe("R-1");
    });
  });

  describe("duplicates, retries and replays", () => {
    it("treats the same event id as a duplicate and creates nothing twice", async () => {
      const t = await seedTenant("dupe");
      expect((await (await post(t, paid("D-1"))).json()).status).toBe("held");
      expect(await (await post(t, paid("D-1"))).json()).toMatchObject({ ok: true, status: "duplicate" });
      expect(await count("inbox_events", t.tenantId)).toBe(1);
      expect(await count("review_requests", t.tenantId)).toBe(1);
    });

    it("takes the same event id in two tenants as two events", async () => {
      const a = await seedTenant("twin-a");
      const b = await seedTenant("twin-b");
      expect((await (await post(a, paid("SAME-1"))).json()).status).toBe("held");
      expect((await (await post(b, paid("SAME-1"))).json()).status).toBe("held");
      expect(await count("review_requests", a.tenantId)).toBe(1);
      expect(await count("review_requests", b.tenantId)).toBe(1);
    });

    it("asks again every time when the sender gives no event id (nothing blocks a repeat)", async () => {
      const t = await seedTenant("noid");
      const body = { client_name: "Ananya Desai", phone: "919876543210", status: "paid" };
      expect((await (await post(t, body)).json()).status).toBe("held");
      expect((await (await post(t, body)).json()).status).toBe("held");
      expect(await count("review_requests", t.tenantId)).toBe(2);
    });

    it("finishes an event that was saved but never processed when the sender retries", async () => {
      const t = await seedTenant("retry");
      await owner.query("insert into inbox_events (tenant_id, source_id, external_id, raw_payload, status) values ($1, $2, 'R-1', $3, 'failed')", [t.tenantId, t.sourceId, JSON.stringify(paid("R-1"))]);
      expect(await (await post(t, paid("R-1"))).json()).toMatchObject({ status: "held" });
      expect((await one("select status from inbox_events where tenant_id = $1", [t.tenantId])).status).toBe("processed");
      expect(await count("review_requests", t.tenantId)).toBe(1);
    });

    it("lets a replay fix an event that was rejected, using the stored payload and the corrected mapping", async () => {
      const t = await seedTenant("replay");
      const payload = { event: "invoice.paid", event_id: "RP-1", client_name: "Kabir", contact: { mobile: "919876543213" } };
      const first = await post(t, payload);
      expect(first.status).toBe(422);
      expect(await first.json()).toMatchObject({ ok: false, field: "phone" });
      const stored = await one("select id, status, error from inbox_events where tenant_id = $1", [t.tenantId]);
      expect(stored.status).toBe("failed");
      expect(stored.error).toMatch(/No WhatsApp number/);
      expect(await count("review_requests", t.tenantId)).toBe(0);

      const fixed: ReplaySource = { sourceId: t.sourceId, tenantId: t.tenantId, fieldMapping: { phone: "contact.mobile" }, triggerRule: {} };
      const result = await replayEvent(db, fixed, stored.id);
      expect(result.outcome).toBe("accepted");
      expect(await count("review_requests", t.tenantId)).toBe(1);
      // Replaying again changes nothing.
      await replayEvent(db, fixed, stored.id);
      expect(await count("review_requests", t.tenantId)).toBe(1);
    });
  });

  describe("events that should not send", () => {
    it("ignores an event that is not a paid or delivered one, but still stores it", async () => {
      const t = await seedTenant("ignored");
      expect(await (await post(t, paid("I-1", { event: "invoice.created" }))).json()).toMatchObject({ ok: true, status: "ignored" });
      expect((await one("select status from inbox_events where tenant_id = $1", [t.tenantId])).status).toBe("ignored");
      expect(await count("customers", t.tenantId)).toBe(0);
      expect(await count("review_requests", t.tenantId)).toBe(0);
    });

    it("follows the source's own trigger rule", async () => {
      const t = await seedTenant("rule");
      await owner.query(`update tenant_sources set trigger_rule = '{"anyOf":["project.delivered"]}' where id = $1`, [t.sourceId]);
      expect((await (await post(t, paid("T-1"))).json()).status).toBe("ignored");
      expect((await (await post(t, paid("T-2", { event: "project.delivered" }))).json()).status).toBe("held");
    });

    it("rejects an event with an unreadable or missing number with 422, and stores it", async () => {
      const t = await seedTenant("invalid");
      const badPhone = await post(t, paid("V-2", { whatsapp_number: "12" }));
      expect(badPhone.status).toBe(422);
      expect(await badPhone.json()).toMatchObject({ field: "phone" });
      const noPhone = await post(t, paid("V-3", { whatsapp_number: "" }));
      expect(noPhone.status).toBe(422);
      expect(await noPhone.json()).toMatchObject({ field: "phone" });
      expect(await count("inbox_events", t.tenantId)).toBe(2);
      expect(await count("review_requests", t.tenantId)).toBe(0);
    });

    it("accepts an event that carries nothing but a number and a status", async () => {
      const t = await seedTenant("bare");
      const res = await post(t, { phone: "919876543210", status: "Paid" });
      expect(res.status).toBe(200);
      expect((await res.json()).status).toBe("held");
      const [c] = (await owner.query("select name from customers where tenant_id = $1", [t.tenantId])).rows;
      expect(c.name).toBe("there");
      expect((await owner.query("select service_label from review_requests where tenant_id = $1", [t.tenantId])).rows[0].service_label).toBeNull();
    });

    it("does not message a customer on the STOP list", async () => {
      const t = await seedTenant("stop", { sending: true });
      await owner.query("insert into suppressions (tenant_id, phone, reason) values ($1, '919876543210', 'STOP')", [t.tenantId]);
      const res = await post(t, paid("S-1"));
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ status: "held", reason: expect.stringMatching(/not to be messaged/) });
      expect(await count("review_requests", t.tenantId)).toBe(0);
      expect((await one("select status from inbox_events where tenant_id = $1", [t.tenantId])).status).toBe("held");
    });
  });

  describe("tenants stay apart", () => {
    it("puts every row under the tenant that owns the key", async () => {
      const a = await seedTenant("apart-a");
      const b = await seedTenant("apart-b");
      await post(a, paid("X-1", { client_name: "For A" }));
      await post(b, paid("X-1", { client_name: "For B", whatsapp_number: "919876543299" }));
      expect((await one("select name from customers where tenant_id = $1", [a.tenantId])).name).toBe("For A");
      expect((await one("select name from customers where tenant_id = $1", [b.tenantId])).name).toBe("For B");
      expect(await count("review_requests", a.tenantId)).toBe(1);
      expect(await count("review_requests", b.tenantId)).toBe(1);
    });

    it("cannot use one tenant's secret on another tenant's key", async () => {
      const a = await seedTenant("cross-a");
      const b = await seedTenant("cross-b");
      const res = await handleWebhook(
        new Request(`http://localhost/api/w/${b.key}`, { method: "POST", headers: { "x-webhook-secret": a.secret }, body: JSON.stringify(paid("C-1")) }),
        b.key,
        db
      );
      expect(res.status).toBe(401);
      expect(await count("inbox_events", b.tenantId)).toBe(0);
    });
  });
});

type ReplaySource = IntakeSource;
