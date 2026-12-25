import "dotenv/config";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createPool } from "@/lib/db/client";
import { createAppDb, type Db } from "@/lib/db/tenant";
import { handleWebhook, type WebhookLimits } from "@/lib/intake/handler";
import { buildItems, importRows } from "@/lib/intake/importer";
import { quickAdd } from "@/lib/intake/quickadd";
import { ensureDefaultSources, loadTenantSource } from "@/lib/intake/sources";
import { clientKey, hit } from "@/lib/ratelimit";

// The inputs added in phase 4 against the real database, connected as app_user. Skips locally without a database;
// CI sets REQUIRE_DB=1 so a missing database fails the build.

const ownerUrl = process.env.DATABASE_URL_DIRECT;
const appUrl = process.env.APP_DATABASE_URL;
const ready = Boolean(ownerUrl && appUrl);
if (!ready && process.env.REQUIRE_DB) throw new Error("REQUIRE_DB is set but DATABASE_URL_DIRECT / APP_DATABASE_URL are missing");

describe.skipIf(!ready)("inputs: quick add, import, rate limits", () => {
  let owner: Pool;
  let appPool: Pool;
  let db: Db;
  const tenantIds: string[] = [];
  const rateKeys: string[] = [];
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  interface Seeded {
    tenantId: string;
    webhookKey: string;
    webhookSecret: string;
  }

  async function seed(label: string, opts: { sending?: boolean } = {}): Promise<Seeded> {
    const tenant = (await owner.query("insert into tenants (name) values ($1) returning id", [`p4-test ${label} ${stamp}`])).rows[0].id as string;
    tenantIds.push(tenant);
    await owner.query("insert into tenant_settings (tenant_id, sending_enabled) values ($1, $2)", [tenant, opts.sending ?? false]);
    const made = await ensureDefaultSources(owner, tenant);
    return { tenantId: tenant, webhookKey: made.webhookKey!, webhookSecret: made.webhookSecret! };
  }

  const one = async (text: string, values: unknown[]) => (await owner.query(text, values)).rows[0];
  const count = async (table: string, tenantId: string, where = "true") => Number((await owner.query(`select count(*)::int as n from ${table} where tenant_id = $1 and ${where}`, [tenantId])).rows[0].n);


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
    if (owner) await owner.query("delete from rate_limits where key like $1 or key like $2", [`%${stamp}%`, "wh:%"]).catch(() => undefined);
    await owner?.end();
    await appPool?.end();
  }, 60_000);

  describe("rate limiter", () => {
    it("allows up to the limit, then refuses, and says when to come back", async () => {
      const key = `rl-${stamp}-a`;
      rateKeys.push(key);
      const results = [];
      // A long window: the counter is a fixed window, so a short one could roll over between two slow calls to Neon.
      for (let i = 0; i < 4; i++) results.push(await hit(db, key, 3, 86_400));
      expect(results.map((r) => r.allowed)).toEqual([true, true, true, false]);
      expect(results[3].count).toBe(4);
      expect(results[3].retryAfter).toBeGreaterThanOrEqual(1);
      expect(results[3].retryAfter).toBeLessThanOrEqual(86_400);
    });

    it("counts concurrent hits exactly: nobody slips under the limit", async () => {
      const key = `rl-${stamp}-b`;
      const results = await Promise.all(Array.from({ length: 12 }, () => hit(db, key, 5, 86_400)));
      expect(results.filter((r) => r.allowed)).toHaveLength(5);
    });

    it("keeps separate counts for separate keys", async () => {
      await hit(db, `rl-${stamp}-c`, 1, 86_400);
      expect((await hit(db, `rl-${stamp}-d`, 1, 86_400)).allowed).toBe(true);
    });

    it("hashes the visitor address", () => {
      const key = clientKey(new Request("http://x", { headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1" } }));
      expect(key).toMatch(/^[0-9a-f]{24}$/);
      expect(key).toBe(clientKey(new Request("http://x", { headers: { "x-forwarded-for": "203.0.113.9" } })));
    });
  });

  describe("default sources", () => {
    it("creates the four sources once, and a webhook secret only when it made the webhook", async () => {
      const t = await seed("sources");
      const types = (await owner.query("select type::text as type from tenant_sources where tenant_id = $1", [t.tenantId])).rows.map((r) => r.type).sort();
      expect(types).toEqual(["csv", "quick_add", "sheet", "webhook"]);
      // The Google Sheet source starts switched off, so a business only gets it when a super admin enables it.
      expect((await owner.query("select enabled from tenant_sources where tenant_id = $1 and type = 'sheet'", [t.tenantId])).rows).toEqual([{ enabled: false }]);
      const again = await ensureDefaultSources(owner, t.tenantId);
      expect(again.created).toEqual([]);
      expect(again.webhookSecret).toBeUndefined();
      // Only the webhook has a secret.
      const withSecret = (await owner.query("select type from tenant_sources where tenant_id = $1 and secret_hash is not null", [t.tenantId])).rows;
      expect(withSecret).toEqual([{ type: "webhook" }]);
    });
  });

  describe("quick add", () => {
    it("adds a customer and a request, held while sending is off", async () => {
      const t = await seed("qa");
      const result = await quickAdd(db, t.tenantId, { name: "Ravi Patel", phone: "91 98765 43210", service: "Haircut" });
      expect(result).toMatchObject({ ok: true, result: { outcome: "accepted", held: true } });
      expect(await count("customers", t.tenantId)).toBe(1);
      const request = await one("select status from review_requests where tenant_id = $1", [t.tenantId]);
      expect(request.status).toBe("held");
    });

    it("schedules when sending is on", async () => {
      const t = await seed("qa-on", { sending: true });
      await quickAdd(db, t.tenantId, { name: "Ravi", phone: "919876543210" });
      expect((await one("select status from review_requests where tenant_id = $1", [t.tenantId])).status).toBe("scheduled");
    });

    it("treats a double click as one request", async () => {
      const t = await seed("qa-twice");
      const first = await quickAdd(db, t.tenantId, { name: "Ravi", phone: "919876543210", service: "Cut" });
      const second = await quickAdd(db, t.tenantId, { name: "Ravi", phone: "919876543210", service: "Cut" });
      expect(first).toMatchObject({ ok: true, result: { outcome: "accepted" } });
      expect(second).toMatchObject({ ok: true, result: { outcome: "duplicate" } });
      expect(await count("review_requests", t.tenantId)).toBe(1);
    });

    it("rejects bad input with the field to highlight, and stores nothing", async () => {
      const t = await seed("qa-bad");
      expect(await quickAdd(db, t.tenantId, { name: "Ravi", phone: "" })).toMatchObject({ ok: false, field: "phone" });
      expect(await quickAdd(db, t.tenantId, { name: "Ravi", phone: "12" })).toMatchObject({ ok: false, field: "phone" });
      expect(await count("review_requests", t.tenantId)).toBe(0);
    });

    it("does not message a number on the STOP list", async () => {
      const t = await seed("qa-stop", { sending: true });
      await owner.query("insert into suppressions (tenant_id, phone, reason) values ($1, '919876543210', 'stop')", [t.tenantId]);
      const result = await quickAdd(db, t.tenantId, { name: "Ravi", phone: "919876543210" });
      expect(result).toMatchObject({ ok: true });
      expect(await count("review_requests", t.tenantId, "status = 'scheduled'")).toBe(0);
    });
  });

  describe("file import", () => {
    const sheet = {
      headers: ["Name", "Phone", "Service", "Invoice"],
      rows: [
        ["Asha", "919876543210", "Hair", "INV-1"],
        ["Ravi", "919123456780", "Cut", "INV-2"],
        ["", "919000000000", "Spa", "INV-3"],
        ["Tom", "+44 7700 900123", "Cut", "INV-4"],
        ["Uma", "12", "Cut", "INV-5"],
      ],
    };
    const items = buildItems(sheet, { name: 0, phone: 1, service: 2, id: 3 });

    it("imports every usable row and reports the rest with their line", async () => {
      const t = await seed("imp");
      const source = await loadTenantSource(db, t.tenantId, "csv");
      const summary = await importRows(db, source, items);
      // Only the number is required: the row with no name is taken, the one with an unreadable number is not.
      expect(summary).toMatchObject({ processed: 5, held: 4, accepted: 0, rejected: 1, duplicate: 0 });
      expect(summary.problems).toEqual([{ line: 6, reason: "The number could not be read" }]);
      expect(await count("review_requests", t.tenantId)).toBe(4);
    });

    it("drops everything as a duplicate when the same file is imported again", async () => {
      const t = await seed("imp-again");
      const source = await loadTenantSource(db, t.tenantId, "csv");
      await importRows(db, source, items);
      const second = await importRows(db, source, items);
      expect(second).toMatchObject({ duplicate: 4, held: 0, accepted: 0 });
      expect(await count("review_requests", t.tenantId)).toBe(4);
    });

    it("applies the same rules as every other input: scheduled when sending is on", async () => {
      const t = await seed("imp-on", { sending: true });
      const source = await loadTenantSource(db, t.tenantId, "csv");
      const summary = await importRows(db, source, items);
      expect(summary).toMatchObject({ accepted: 4, held: 0 });
      expect(await count("review_requests", t.tenantId, "status = 'scheduled'")).toBe(4);
    });

    it("never reaches another tenant's data, even with that tenant's id in the rows", async () => {
      const a = await seed("imp-a");
      const b = await seed("imp-b");
      const source = await loadTenantSource(db, a.tenantId, "csv");
      await importRows(db, source, items);
      expect(await count("review_requests", b.tenantId)).toBe(0);
      expect(await count("customers", b.tenantId)).toBe(0);
    });
  });

  describe("webhook rate limits", () => {
    const send = (t: Seeded, secret: string, id: string, ip: string, limits?: WebhookLimits) =>
      handleWebhook(
        new Request(`http://localhost/api/w/${t.webhookKey}`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-webhook-secret": secret, "x-forwarded-for": ip },
          body: JSON.stringify({ event: "invoice.paid", event_id: id, client_name: "Asha", whatsapp_number: "919876543210" }),
        }),
        t.webhookKey,
        db,
        limits
      );

    it("slows down guessing: after too many wrong secrets from one address, it answers 429", async () => {
      const t = await seed("wh-guess");
      const limits = { badSecretsPer10Min: 3, perSourcePerMinute: 100, badSecretWindow: 86_400, sourceWindow: 86_400 };
      const ip = `198.51.100.${(Date.now() % 200) + 1}-${stamp}`;
      const codes = [];
      for (let i = 0; i < 5; i++) codes.push((await send(t, "wrong", `G-${i}`, ip, limits)).status);
      expect(codes).toEqual([401, 401, 401, 429, 429]);
      const blocked = await send(t, "wrong", "G-x", ip, limits);
      expect(blocked.headers.get("retry-after")).toMatch(/^\d+$/);
    });

    it("keeps guessers from different addresses apart", async () => {
      const t = await seed("wh-apart");
      const limits = { badSecretsPer10Min: 1, perSourcePerMinute: 100, badSecretWindow: 86_400, sourceWindow: 86_400 };
      expect((await send(t, "wrong", "A-1", `ip-a-${stamp}`, limits)).status).toBe(401);
      expect((await send(t, "wrong", "A-2", `ip-b-${stamp}`, limits)).status).toBe(401);
    });

    it("refuses a source that sends faster than its limit, and the refused events are not stored", async () => {
      const t = await seed("wh-flood");
      const limits = { badSecretsPer10Min: 20, perSourcePerMinute: 3, badSecretWindow: 86_400, sourceWindow: 86_400 };
      const ip = `ip-flood-${stamp}`;
      const codes = [];
      for (let i = 0; i < 5; i++) codes.push((await send(t, t.webhookSecret, `F-${i}`, ip, limits)).status);
      expect(codes).toEqual([200, 200, 200, 429, 429]);
      expect(await count("inbox_events", t.tenantId)).toBe(3);
    });

    it("does not let strangers use up a real sender's allowance", async () => {
      const t = await seed("wh-fair");
      const limits = { badSecretsPer10Min: 100, perSourcePerMinute: 2, badSecretWindow: 86_400, sourceWindow: 86_400 };
      for (let i = 0; i < 10; i++) await send(t, "wrong", `S-${i}`, `ip-s-${stamp}-${i}`, limits);
      expect((await send(t, t.webhookSecret, "REAL-1", `ip-real-${stamp}`, limits)).status).toBe(200);
    });
  });
});
