import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadAiStatus } from "@/lib/ai/config";
import { previewSample } from "@/lib/admin/preview";
import { saveDefaults } from "@/lib/business-settings";
import { loadSetup } from "@/lib/dashboard/context";
import { ingestEvent, type IntakeSource } from "@/lib/intake/pipeline";
import { previewPayload } from "@/lib/intake/preview";
import { dbReady, openTestDb, stamp, type TestDb } from "./helpers/db";
import { seedTenant } from "./helpers/seed";

// What a business can configure on its own, and what happens when a sender leaves details out: a CRM that gives only a
// number and a status must still work, and every default must belong to one business.

const master = randomBytes(32);

describe("previewing a sample payload", () => {
  const base = { mapping: {}, trigger: {}, defaultCountry: "IN", standInName: "there", defaultService: null, businessName: "Salon X" };

  it("accepts a payload with only a number and a status", () => {
    const p = previewPayload({ ...base, payload: { phone: "919876543210", status: "paid" } });
    expect(p.verdict).toBe("accepted");
    expect(p.rows.find((r) => r.label === "Customer name")?.value).toContain('"there"');
    expect(p.rows.find((r) => r.label === "Service")?.value).toContain("Salon X");
    expect(p.rows.find((r) => r.label === "Event ID")?.value).toContain("new request");
  });
  it("says why an event would be ignored or rejected, and lists the paths so a field can be mapped", () => {
    expect(previewPayload({ ...base, payload: { phone: "919876543210", status: "pending" }, trigger: { anyOf: ["paid"] } }).verdict).toBe("ignored");
    const noNumber = previewPayload({ ...base, payload: { customer: { mobile_no: "919876543210" }, status: "paid" } });
    expect(noNumber.verdict).toBe("rejected");
    expect(noNumber.paths).toContainEqual({ path: "customer.mobile_no", value: "919876543210" });
    expect(previewPayload({ ...base, payload: { customer: { mobile_no: "919876543210" }, status: "paid" }, mapping: { phone: "customer.mobile_no" } }).verdict).toBe("accepted");
  });
});

describe.skipIf(!dbReady)("per-business defaults against the real database", () => {
  let t: TestDb;
  const saved: Record<string, string | undefined> = {};

  beforeAll(() => {
    t = openTestDb();
    saved.MASTER_KEY = process.env.MASTER_KEY;
    process.env.MASTER_KEY = master.toString("base64");
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });
  afterAll(async () => {
    if (saved.MASTER_KEY === undefined) delete process.env.MASTER_KEY;
    else process.env.MASTER_KEY = saved.MASTER_KEY;
    await t.close();
  }, 60_000);

  const one = async (text: string, values: unknown[]) => (await t.owner.query(text, values)).rows[0];

  async function webhook(label: string, opts: { sending?: boolean } = {}) {
    const tenantId = await seedTenant(t, label, { sending: opts.sending ?? true, delay: 0 });
    const sourceId = (await one("insert into tenant_sources (tenant_id, type, name, public_key, secret_hash) values ($1, 'webhook', 'CRM', $2, 'x') returning id", [tenantId, `bs-${stamp}-${randomBytes(3).toString("hex")}`])).id as string;
    const source: IntakeSource = { sourceId, tenantId, fieldMapping: {}, triggerRule: {} };
    const send = (body: Record<string, unknown>) => ingestEvent(t.db, source, body, JSON.stringify(body));
    return { tenantId, sourceId, source, send };
  }

  it("takes a number and a status and nothing else, using the business's stand-ins", async () => {
    const w = await webhook("bare");
    await t.owner.query("update tenant_settings set default_customer_name = 'valued guest', default_service_label = 'your visit' where tenant_id = $1", [w.tenantId]);
    const result = await w.send({ phone: "919876543210", status: "Paid" });
    expect(result).toMatchObject({ outcome: "accepted", held: false });
    expect((await one("select name from customers where tenant_id = $1", [w.tenantId])).name).toBe("valued guest");
    const req = await one("select service_label from review_requests where tenant_id = $1", [w.tenantId]);
    expect(req.service_label).toBeNull(); // resolved when the message goes out, so changing the setting applies at once
  });

  it("never replaces a real name with the stand-in, and replaces the stand-in with a real name", async () => {
    const w = await webhook("names");
    await w.send({ phone: "919876543210", status: "paid" });
    expect((await one("select name from customers where tenant_id = $1", [w.tenantId])).name).toBe("there");
    await w.send({ phone: "919876543210", status: "paid", name: "Meera Shah" });
    expect((await one("select name from customers where tenant_id = $1", [w.tenantId])).name).toBe("Meera Shah");
    await w.send({ phone: "919876543210", status: "paid" });
    expect((await one("select name from customers where tenant_id = $1", [w.tenantId])).name).toBe("Meera Shah");
  });

  it("with no event id, every call asks again, and every payload is stored", async () => {
    const w = await webhook("window");
    expect(await w.send({ phone: "919876543210", status: "paid" })).toMatchObject({ outcome: "accepted" });
    expect(await w.send({ phone: "919876543210", status: "paid" })).toMatchObject({ outcome: "accepted" });
    expect(await w.send({ phone: "919876543211", status: "paid" })).toMatchObject({ outcome: "accepted" });
    expect((await one("select count(*)::int as n from inbox_events where tenant_id = $1", [w.tenantId])).n).toBe(3);
    expect((await one("select count(*)::int as n from review_requests where tenant_id = $1", [w.tenantId])).n).toBe(3);
    // An event that does carry an id is matched by id, so a retry from the sender never asks twice.
    expect(await w.send({ phone: "919876543210", status: "paid", event_id: "E-1" })).toMatchObject({ outcome: "accepted" });
    expect(await w.send({ phone: "919876543210", status: "paid", event_id: "E-1" })).toMatchObject({ outcome: "duplicate" });
  });

  it("reads a number with no country code in the business's own country, India unless it chose another", async () => {
    const india = await webhook("country-in");
    expect(await india.send({ phone: "98765 43210", status: "paid" })).toMatchObject({ outcome: "accepted" });
    expect((await one("select phone from customers where tenant_id = $1", [india.tenantId])).phone).toBe("919876543210");
    const uk = await webhook("country-gb");
    await t.owner.query("update tenant_settings set default_country = 'GB' where tenant_id = $1", [uk.tenantId]);
    expect(await uk.send({ phone: "07700 900123", status: "paid" })).toMatchObject({ outcome: "accepted" });
    expect((await one("select phone from customers where tenant_id = $1", [uk.tenantId])).phone).toBe("447700900123");
    // A number that carries its own country code is never reinterpreted.
    expect(await uk.send({ phone: "+91 98765 43210", status: "paid" })).toMatchObject({ outcome: "accepted" });
    expect((await one("select count(*)::int as n from customers where tenant_id = $1 and phone = '919876543210'", [uk.tenantId])).n).toBe(1);
  });

  it("still refuses an event with no usable number", async () => {
    const w = await webhook("nonumber");
    expect(await w.send({ status: "paid", name: "Meera" })).toMatchObject({ outcome: "rejected", field: "phone" });
  });

  it("saves the stand-ins for one business only", async () => {
    const a = await webhook("save-a");
    const b = await webhook("save-b");
    expect(await saveDefaults(t.db, a.tenantId, { customerName: " friend ", serviceLabel: "table booking" }, "user:test")).toEqual({ ok: true });
    expect(await one("select default_customer_name, default_service_label from tenant_settings where tenant_id = $1", [a.tenantId])).toEqual({ default_customer_name: "friend", default_service_label: "table booking" });
    expect(await one("select default_customer_name, default_service_label from tenant_settings where tenant_id = $1", [b.tenantId])).toEqual({ default_customer_name: "there", default_service_label: null });
    expect(await saveDefaults(t.db, a.tenantId, { customerName: "", serviceLabel: "" }, "admin:test")).toEqual({ ok: true });
    expect(await one("select default_customer_name, default_service_label from tenant_settings where tenant_id = $1", [a.tenantId])).toEqual({ default_customer_name: "there", default_service_label: null });
    expect((await loadSetup(t.db, b.tenantId)).defaultCountry).toBe("IN");
  });

  it("previews a sample against a business's own source and settings", async () => {
    const w = await webhook("preview");
    await t.owner.query("update tenant_settings set default_customer_name = 'friend' where tenant_id = $1", [w.tenantId]);
    const adminDb = t.adminDb ?? t.db;
    const ok = await previewSample(adminDb, w.tenantId, w.sourceId, JSON.stringify({ phone: "919876543210", status: "paid" }));
    expect(ok).toMatchObject({ preview: { verdict: "accepted" } });
    expect("preview" in ok && ok.preview.rows.find((r) => r.label === "Customer name")?.value).toContain("friend");
    expect(await previewSample(adminDb, w.tenantId, w.sourceId, "not json")).toEqual({ error: "The sample is not valid JSON." });
    // Another business's source id finds nothing.
    const other = await webhook("preview-other");
    expect(await previewSample(adminDb, w.tenantId, other.sourceId, "{}")).toEqual({ error: "No such source." });
  });

  it("reports the AI status without ever returning the key", async () => {
    const w = await webhook("status");
    await t.owner.query("update tenant_settings set ai_key_enc = 'v1.x.y', ai_provider = 'openai', ai_enabled = true where tenant_id = $1", [w.tenantId]);
    const status = await loadAiStatus(t.db, w.tenantId);
    expect(status).toMatchObject({ enabled: true, hasOwnKey: true, provider: "openai", via: "own" });
    expect(JSON.stringify(status)).not.toContain("v1.x.y");
  });
});
