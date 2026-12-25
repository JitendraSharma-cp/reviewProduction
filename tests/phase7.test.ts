import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { adminActor, createTenant, inviteMember, resetLinkFor, rotateSourceSecret, saveSource, saveWhatsapp, setMemberActive, setTenantStatus } from "@/lib/admin/tenants";
import { toCsv } from "@/lib/csv";
import { connectSheet } from "@/lib/dashboard/sheet";
import { adminAudit, adminFeedback, adminHealth, adminMessages, adminTenants, listFeedback, listRequests, ownerStats } from "@/lib/dashboard/queries";
import { withTenant } from "@/lib/db/tenant";
import { decryptSecret } from "@/lib/crypto/secrets";
import { hashSecret } from "@/lib/intake/credentials";
import { sameOrigin } from "@/lib/origin";
import { ADMIN_MAX_DELAY_SECONDS, MIN_DELAY_SECONDS, OWNER_MAX_DELAY_SECONDS, delaySecondsOf, describeDelay, parsePlaceId, saveSettings, setSending } from "@/lib/settings";
import { adminReady, openTestDb, stamp, type TestDb } from "./helpers/db";
import { seedRequest, seedTenant } from "./helpers/seed";

// The dashboards' data layer as the real roles: application role for a business's own view, admin role for the super
// admin's. WhatsApp is never called. No browser is involved here (see the notes in plan/05 for the live HTTP check).

const master = randomBytes(32);

describe("small helpers", () => {
  it("neutralises spreadsheet formulas in CSV cells and quotes everything", () => {
    const out = toCsv(["Name", "Note"], [["=HYPERLINK(\"http://x\")", "+1"], ["@SUM(A1)", '-2 "quoted"'], ["fine", null], ["\tTab", 5]]);
    const rows = out.trim().split("\r\n");
    expect(rows[1]).toBe('"\'=HYPERLINK(""http://x"")","\'+1"');
    expect(rows[2]).toBe('"\'@SUM(A1)","\'-2 ""quoted"""');
    expect(rows[3]).toBe('"fine",""');
    expect(rows[4]).toBe("\"'\tTab\",\"5\"");
  });
  it("accepts only same-site requests for data changes", () => {
    const make = (origin: string | null, host = "app.example.com") => new Request("https://app.example.com/api/x", { method: "POST", headers: { ...(origin ? { origin } : {}), host } });
    expect(sameOrigin(make("https://app.example.com"))).toBe(true);
    expect(sameOrigin(make("https://evil.example"))).toBe(false);
    expect(sameOrigin(make(null))).toBe(false);
    expect(sameOrigin(make("not a url"))).toBe(false);
  });
  it("reads a Place ID from an id or a pasted review link, and rejects anything else", () => {
    expect(parsePlaceId("ChIJk-6QF66bXjkRJhE1lPArl4U")).toBe("ChIJk-6QF66bXjkRJhE1lPArl4U");
    expect(parsePlaceId("https://search.google.com/local/writereview?placeid=ChIJk-6QF66bXjkRJhE1lPArl4U")).toBe("ChIJk-6QF66bXjkRJhE1lPArl4U");
    expect(parsePlaceId("  ")).toBeNull();
    for (const bad of ["short", "has spaces in it ok", "javascript:alert(1)", "https://example.com/?placeid=short", "a/b/c/d/e/f/g/h/i/j/k"]) expect(() => parsePlaceId(bad)).toThrow();
  });
});

describe.skipIf(!adminReady)("roles: application vs super admin", () => {
  let t: TestDb;
  let a: string;
  let b: string;
  beforeAll(async () => {
    t = openTestDb();
    a = await seedTenant(t, "role-a");
    b = await seedTenant(t, "role-b");
    await seedRequest(t, a, { job: false });
    await seedRequest(t, b, { job: false });
  });
  afterAll(async () => {
    await t.close();
  }, 60_000);

  it("neither role bypasses row-level security by attribute", async () => {
    const rows = (await t.owner.query("select rolname, rolbypassrls, rolsuper from pg_roles where rolname in ('app_user', 'admin_user')")).rows;
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row).toMatchObject({ rolbypassrls: false, rolsuper: false });
  });

  it("the application role sees one business at a time and nothing with no business set", async () => {
    expect((await t.db.execute(sql`select count(*)::int as n from review_requests`)).rows[0]).toMatchObject({ n: 0 });
    const own = await withTenant(t.db, a, (tx) => tx.execute(sql`select tenant_id from review_requests`));
    expect(own.rows.map((r) => r.tenant_id)).toEqual([a]);
  });

  it("the admin role sees every business, which is the point of it", async () => {
    const all = await t.adminDb!.execute(sql`select distinct tenant_id from review_requests where tenant_id in (${a}, ${b})`);
    expect(all.rows.map((r) => r.tenant_id).sort()).toEqual([a, b].sort());
  });

  it("memberships and invites are per business: one business never sees another's", async () => {
    const userA = `ua-${stamp}`;
    const userB = `ub-${stamp}`;
    try {
      for (const [id, tenant] of [[userA, a], [userB, b]] as const) {
        await t.owner.query("insert into users (id, name, email) values ($1, 'x', $2)", [id, `${id}@example.test`]);
        await t.owner.query("insert into memberships (user_id, tenant_id, role) values ($1, $2, 'owner')", [id, tenant]);
        await t.owner.query("insert into invites (tenant_id, email, role, token_hash, kind, expires_at, created_by) values ($1, $2, 'owner', $3, 'invite', now() + interval '1 day', 'admin:test')", [tenant, `${id}@example.test`, `hash-${id}`]);
      }
      const own = await withTenant(t.db, a, async (tx) => ({
        members: (await tx.execute(sql`select user_id from memberships`)).rows.map((r) => r.user_id),
        invites: (await tx.execute(sql`select email from invites`)).rows.map((r) => r.email),
      }));
      expect(own.members).toEqual([userA]);
      expect(own.invites).toEqual([`${userA}@example.test`]);
      expect((await t.db.execute(sql`select count(*)::int as n from memberships`)).rows[0]).toMatchObject({ n: 0 });
      await expect(withTenant(t.db, a, (tx) => tx.execute(sql`insert into memberships (user_id, tenant_id, role) values (${userB}, ${b}, 'owner')`))).rejects.toThrow();
    } finally {
      await t.owner.query("delete from invites where token_hash = any($1)", [[`hash-${userA}`, `hash-${userB}`]]);
      await t.owner.query("delete from users where id = any($1)", [[userA, userB]]);
    }
  });

  it("the application role cannot read the admin policy's reach, make a super admin, or become the admin role", async () => {
    await expect(t.db.execute(sql`insert into memberships (user_id, tenant_id, role) values ('nobody', null, 'super_admin')`)).rejects.toThrow();
    await expect(t.db.execute(sql`set role admin_user`)).rejects.toThrow();
    await expect(withTenant(t.db, a, (tx) => tx.execute(sql`select * from invites where tenant_id = ${b}`)).then((r) => r.rows)).resolves.toEqual([]);
  });

  it("the admin role cannot change or delete the audit log, delete a business, or touch login tables", async () => {
    await withTenant(t.adminDb!, a, (tx) => tx.execute(sql`insert into audit_log (tenant_id, actor, action, entity) values (${a}, 'admin:test', 'test.row', 'test')`));
    await expect(t.adminDb!.execute(sql`update audit_log set action = 'x' where tenant_id = ${a}`)).rejects.toThrow();
    await expect(t.adminDb!.execute(sql`delete from audit_log where tenant_id = ${a}`)).rejects.toThrow();
    await expect(t.adminDb!.execute(sql`delete from tenants where id = ${a}`)).rejects.toThrow();
    await expect(t.adminDb!.execute(sql`insert into users (id, name, email) values ('x', 'x', 'x@x')`)).rejects.toThrow();
    await expect(t.adminDb!.execute(sql`select * from accounts limit 1`)).rejects.toThrow();
  });
});

describe.skipIf(!adminReady)("dashboards and settings", () => {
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

  const admin = () => t.adminDb!;
  const one = async (text: string, values: unknown[]) => (await t.owner.query(text, values)).rows[0];
  const actor = adminActor("test-admin");
  const make = async (label: string) => {
    const made = await createTenant(admin(), t.adminPool!, `p7-test ${label} ${stamp}`, actor);
    t.tenantIds.push(made.tenantId);
    return made;
  };

  it("leaves nothing behind when creating a business fails part way", async () => {
    const name = `p7-test halfway ${stamp}`;
    const broken = { query: async () => Promise.reject(new Error("sources failed")) };
    await expect(createTenant(admin(), broken as never, name, actor)).rejects.toThrow("sources failed");
    expect((await t.owner.query("select 1 from tenants where name = $1", [name])).rowCount).toBe(0);
  });

  it("a super admin creates a business with its four sources, settings and an audit line, and the secret is only a hash in the database", async () => {
    const made = await make("create");
    expect(made.webhookKey).toBeTruthy();
    expect(made.webhookSecret).toMatch(/^whs_/);
    const sources = (await t.owner.query("select type, secret_hash, enabled from tenant_sources where tenant_id = $1 order by type", [made.tenantId])).rows;
    expect(sources.map((s) => s.type).sort()).toEqual(["csv", "quick_add", "sheet", "webhook"]);
    // The Google Sheet is there but off until a super admin gives the business the feature.
    expect(sources.find((s) => s.type === "sheet").enabled).toBe(false);
    expect(sources.find((s) => s.type === "webhook").secret_hash).toBe(hashSecret(made.webhookSecret!));
    expect((await one("select sending_enabled from tenant_settings where tenant_id = $1", [made.tenantId])).sending_enabled).toBe(false);
    expect((await one("select actor from audit_log where tenant_id = $1 and action = 'tenant.created'", [made.tenantId])).actor).toBe(actor);
    await expect(createTenant(admin(), t.adminPool!, " ", actor)).rejects.toThrow();
  });

  it("settings: the owner's delay limit is tighter than the admin's, and bad values are refused with a reason", async () => {
    const { tenantId } = await make("settings");
    const good = { placeId: "ChIJk-6QF66bXjkRJhE1lPArl4U", ownerPhone: "919811122233", delaySeconds: 1800 };
    expect(await saveSettings(t.db, tenantId, good, "user:o", { maxDelaySeconds: OWNER_MAX_DELAY_SECONDS })).toEqual({ ok: true });
    expect(await one("select google_place_id, owner_alert_phone, send_delay_seconds from tenant_settings where tenant_id = $1", [tenantId])).toEqual({ google_place_id: "ChIJk-6QF66bXjkRJhE1lPArl4U", owner_alert_phone: "919811122233", send_delay_seconds: 1800 });
    expect(await saveSettings(t.db, tenantId, { ...good, delaySeconds: OWNER_MAX_DELAY_SECONDS + 1 }, "user:o", { maxDelaySeconds: OWNER_MAX_DELAY_SECONDS })).toMatchObject({ ok: false, error: expect.stringContaining("at most") });
    expect(await saveSettings(admin(), tenantId, { ...good, delaySeconds: OWNER_MAX_DELAY_SECONDS + 1 }, actor, { maxDelaySeconds: ADMIN_MAX_DELAY_SECONDS })).toEqual({ ok: true });
    expect(await saveSettings(t.db, tenantId, { ...good, ownerPhone: "12" }, "user:o", { maxDelaySeconds: 6000 })).toMatchObject({ ok: false, error: expect.stringContaining("WhatsApp") });
    expect(await saveSettings(t.db, tenantId, { ...good, placeId: "no good!" }, "user:o", { maxDelaySeconds: 6000 })).toMatchObject({ ok: false, error: expect.stringContaining("Place ID") });
    expect(await saveSettings(t.db, tenantId, { ...good, delaySeconds: "abc" }, "user:o", { maxDelaySeconds: 6000 })).toMatchObject({ ok: false });
    // The country picked here is the one a number without a country code is read in.
    expect(await saveSettings(t.db, tenantId, { ...good, defaultCountry: "GB", ownerPhone: "07700 900123" }, "user:o", { maxDelaySeconds: OWNER_MAX_DELAY_SECONDS })).toEqual({ ok: true });
    expect(await one("select default_country, owner_alert_phone from tenant_settings where tenant_id = $1", [tenantId])).toEqual({ default_country: "GB", owner_alert_phone: "447700900123" });
  });

  it("settings: the wait is at least 10 seconds, and the hours, minutes and seconds boxes add up", async () => {
    const { tenantId } = await make("delay");
    const base = { placeId: "ChIJk-6QF66bXjkRJhE1lPArl4U", ownerPhone: "" };
    expect(await saveSettings(t.db, tenantId, { ...base, delaySeconds: MIN_DELAY_SECONDS - 1 }, "user:o", { maxDelaySeconds: OWNER_MAX_DELAY_SECONDS })).toMatchObject({ ok: false, error: expect.stringContaining("at least 10 seconds") });
    expect(await saveSettings(t.db, tenantId, { ...base, delaySeconds: MIN_DELAY_SECONDS }, "user:o", { maxDelaySeconds: OWNER_MAX_DELAY_SECONDS })).toEqual({ ok: true });
    expect((await one("select send_delay_seconds from tenant_settings where tenant_id = $1", [tenantId])).send_delay_seconds).toBe(10);

    const form = new FormData();
    form.set("delayHours", "1");
    form.set("delayMinutes", "2");
    form.set("delaySeconds", "3");
    expect(delaySecondsOf(form)).toBe(3723);
    const blank = new FormData();
    blank.set("delayHours", "");
    blank.set("delaySeconds", "30");
    expect(delaySecondsOf(blank)).toBe(30);
    const bad = new FormData();
    bad.set("delaySeconds", "abc");
    expect(Number.isNaN(delaySecondsOf(bad))).toBe(true);
    expect(describeDelay(3723)).toBe("1 hour 2 minutes 3 seconds");
    expect(describeDelay(10)).toBe("10 seconds");
  });

  it("sending: cannot be turned on without a Place ID; turning it on releases held requests once, off holds nothing back", async () => {
    const { tenantId } = await make("sending");
    const held = await seedRequest(t, tenantId, { status: "held", job: false });
    expect(await setSending(t.db, tenantId, true, "user:o")).toMatchObject({ ok: false, error: expect.stringContaining("Place ID") });
    expect((await one("select sending_enabled from tenant_settings where tenant_id = $1", [tenantId])).sending_enabled).toBe(false);

    await saveSettings(t.db, tenantId, { placeId: "ChIJk-6QF66bXjkRJhE1lPArl4U", ownerPhone: "", delaySeconds: 300 }, "user:o", { maxDelaySeconds: 6000 });
    expect(await setSending(t.db, tenantId, true, "user:o")).toEqual({ ok: true, released: 1 });
    expect((await one("select status from review_requests where id = $1", [held.requestId])).status).toBe("scheduled");
    expect((await one("select count(*)::int as n from jobs where tenant_id = $1 and type = 'send_request'", [tenantId])).n).toBe(1);
    expect(await setSending(t.db, tenantId, true, "user:o")).toEqual({ ok: true, released: 0 });
    expect(await setSending(t.db, tenantId, false, "user:o")).toEqual({ ok: true, released: 0 });
    expect((await t.owner.query("select action from audit_log where tenant_id = $1 and action like 'sending.%' order by at", [tenantId])).rows.map((r) => r.action)).toEqual(["sending.on", "sending.on", "sending.off"]);
  });

  it("WhatsApp settings: the token is stored encrypted, kept when left blank, and never written to the audit log", async () => {
    const { tenantId } = await make("whatsapp");
    expect(await saveWhatsapp(admin(), tenantId, { mode: "own", phoneNumberId: "12345", clientTemplate: "review_buttons", alertTemplate: "", token: "" }, actor)).toMatchObject({ ok: false, error: expect.stringContaining("token") });
    expect(await saveWhatsapp(admin(), tenantId, { mode: "own", phoneNumberId: "", token: "abc" }, actor)).toMatchObject({ ok: false, error: expect.stringContaining("phone number ID") });
    expect(await saveWhatsapp(admin(), tenantId, { mode: "own", phoneNumberId: "12345", clientTemplate: "Bad Name!", token: "abc" }, actor)).toMatchObject({ ok: false });
    // There is no shared CreatPix number any more: only "own" and "disabled" are accepted.
    expect(await saveWhatsapp(admin(), tenantId, { mode: "shared", clientTemplate: "review_buttons" }, actor)).toMatchObject({ ok: false });

    expect(await saveWhatsapp(admin(), tenantId, { mode: "own", phoneNumberId: "12345", clientTemplate: "review_buttons", alertTemplate: "owner_alert", token: "EAAB-secret-token" }, actor)).toEqual({ ok: true });
    const row = await one("select access_token_enc, phone_number_id, sender_mode, client_template, alert_template from tenant_whatsapp where tenant_id = $1", [tenantId]);
    expect(row.access_token_enc).not.toContain("EAAB-secret-token");
    expect(decryptSecret(row.access_token_enc, tenantId, "whatsapp_access_token", master)).toBe("EAAB-secret-token");
    expect(row).toMatchObject({ phone_number_id: "12345", sender_mode: "own", client_template: "review_buttons", alert_template: "owner_alert" });

    expect(await saveWhatsapp(admin(), tenantId, { mode: "own", phoneNumberId: "12345", clientTemplate: "review_buttons", token: "" }, actor)).toEqual({ ok: true });
    expect((await one("select access_token_enc from tenant_whatsapp where tenant_id = $1", [tenantId])).access_token_enc).toBe(row.access_token_enc);
    await saveWhatsapp(admin(), tenantId, { mode: "disabled", clientTemplate: "review_buttons" }, actor);
    expect(await one("select access_token_enc, phone_number_id from tenant_whatsapp where tenant_id = $1", [tenantId])).toEqual({ access_token_enc: null, phone_number_id: null });
    const log = JSON.stringify((await t.owner.query("select after from audit_log where tenant_id = $1", [tenantId])).rows);
    expect(log).not.toContain("EAAB-secret-token");
    expect(log).toContain("tokenChanged");
  });

  it("a new secret replaces the old one at once, and is only a hash in the database", async () => {
    const made = await make("rotate");
    const source = await one("select id from tenant_sources where tenant_id = $1 and type = 'webhook'", [made.tenantId]);
    const rotated = await rotateSourceSecret(admin(), made.tenantId, source.id, actor);
    expect(rotated!.secret).not.toBe(made.webhookSecret);
    expect((await one("select secret_hash from tenant_sources where id = $1", [source.id])).secret_hash).toBe(hashSecret(rotated!.secret));
    const quick = await one("select id from tenant_sources where tenant_id = $1 and type = 'quick_add'", [made.tenantId]);
    expect(await rotateSourceSecret(admin(), made.tenantId, quick.id, actor)).toBeNull();
    expect(JSON.stringify((await t.owner.query("select after from audit_log where tenant_id = $1", [made.tenantId])).rows)).not.toContain(rotated!.secret);
  });

  it("source settings are validated: unknown mapping fields and bad rules are refused", async () => {
    const made = await make("source");
    const source = (await one("select id from tenant_sources where tenant_id = $1 and type = 'webhook'", [made.tenantId])).id as string;
    const ok = { enabled: true, fieldMapping: { phone: "data.mobile" }, triggerRule: { anyOf: ["invoice.paid"] } };
    expect(await saveSource(admin(), made.tenantId, source, ok, actor)).toEqual({ ok: true });
    expect(await one("select field_mapping, trigger_rule from tenant_sources where id = $1", [source])).toEqual({ field_mapping: { phone: "data.mobile" }, trigger_rule: { anyOf: ["invoice.paid"] } });
    expect(await saveSource(admin(), made.tenantId, source, { ...ok, fieldMapping: { nonsense: "x" } }, actor)).toMatchObject({ ok: false, error: expect.stringContaining("Unknown field") });
    expect(await saveSource(admin(), made.tenantId, source, { ...ok, triggerRule: { evil: 1 } }, actor)).toMatchObject({ ok: false });
    expect(await saveSource(admin(), made.tenantId, "00000000-0000-4000-8000-000000000000", ok, actor)).toMatchObject({ ok: false, error: "No such source." });
  });

  it("invites and reset links: made by the admin, one-time links, member can be disabled", async () => {
    const { tenantId } = await make("people");
    expect(await inviteMember(admin(), tenantId, { email: "not-an-email", role: "owner" }, actor)).toMatchObject({ ok: false });
    expect(await inviteMember(admin(), tenantId, { email: "x@example.test", role: "super_admin" }, actor)).toMatchObject({ ok: false });
    const invite = await inviteMember(admin(), tenantId, { email: `P7-Owner-${stamp}@Example.test`, role: "owner" }, actor);
    expect(invite).toMatchObject({ ok: true, url: expect.stringContaining("/accept/") });
    const stored = await one("select email, role, token_hash, used_at from invites where tenant_id = $1", [tenantId]);
    expect(stored).toMatchObject({ email: `p7-owner-${stamp}@example.test`, role: "owner", used_at: null });
    expect(invite.ok && invite.url).not.toContain(stored.token_hash);

    // a real member, to reset and disable
    const userId = `u-${stamp}`;
    await t.owner.query("insert into users (id, name, email) values ($1, 'Member', $2)", [userId, `p7-member-${stamp}@example.test`]);
    await t.owner.query("insert into memberships (user_id, tenant_id, role) values ($1, $2, 'staff')", [userId, tenantId]);
    expect(await resetLinkFor(admin(), tenantId, userId, actor)).toMatchObject({ ok: true });
    expect(await resetLinkFor(admin(), tenantId, "someone-else", actor)).toMatchObject({ ok: false });
    await setMemberActive(admin(), tenantId, userId, false, actor);
    expect((await t.db.execute(sql`select * from memberships_for_user(${userId})`)).rows[0]).toMatchObject({ active: false, role: "staff" });
    await setTenantStatus(admin(), tenantId, "paused", actor);
    expect((await t.db.execute(sql`select * from memberships_for_user(${userId})`)).rows[0]).toMatchObject({ tenant_status: "paused" });
    await t.owner.query("delete from users where id = $1", [userId]);
  });

  it("a sheet connection is made once, shows its secret once, and a new secret replaces it", async () => {
    const { tenantId } = await make("sheet");
    // A super admin gives the business the feature: its sheet source is switched on, with no secret yet.
    await t.owner.query("update tenant_sources set enabled = true where tenant_id = $1 and type = 'sheet'", [tenantId]);
    const first = await connectSheet(t.db, tenantId, "user:o");
    expect(first).toMatchObject({ created: true, secret: expect.stringMatching(/^whs_/) });
    const again = await connectSheet(t.db, tenantId, "user:o");
    expect(again).toEqual({ publicKey: first.publicKey, created: false });
    const rotated = await connectSheet(t.db, tenantId, "user:o", { rotate: true });
    expect(rotated.publicKey).toBe(first.publicKey);
    expect(rotated.secret).not.toBe(first.secret);
    expect((await one("select secret_hash from tenant_sources where tenant_id = $1 and type = 'sheet'", [tenantId])).secret_hash).toBe(hashSecret(rotated.secret!));
    expect((await one("select count(*)::int as n from tenant_sources where tenant_id = $1 and type = 'sheet'", [tenantId])).n).toBe(1);
  });

  it("owner lists show only their own business, filter, search safely and page", async () => {
    const a = await make("list-a");
    const b = await make("list-b");
    for (let i = 0; i < 3; i++) await seedRequest(t, a.tenantId, { name: `Alpha ${i}`, status: i === 0 ? "escalated" : "sent", job: false });
    await seedRequest(t, a.tenantId, { name: "100% Match_Name", status: "held", job: false });
    await seedRequest(t, b.tenantId, { name: "Beta Secret", status: "sent", job: false });

    const stats = await ownerStats(t.db, a.tenantId);
    expect(stats).toMatchObject({ total: 4, sent: 3, escalated: 1, held: 1 });
    const all = await listRequests(t.db, a.tenantId, { page: 1 });
    expect(all.total).toBe(4);
    expect(all.rows.map((r) => r.name).join()).not.toContain("Beta");
    expect((await listRequests(t.db, a.tenantId, { page: 1, status: "held" })).rows.map((r) => r.name)).toEqual(["100% Match_Name"]);
    expect((await listRequests(t.db, a.tenantId, { page: 1, status: "nonsense" })).total).toBe(4);
    expect((await listRequests(t.db, a.tenantId, { page: 1, q: "Beta" })).total).toBe(0);
    expect((await listRequests(t.db, a.tenantId, { page: 1, q: "100% Match_" })).total).toBe(1);
    expect((await listRequests(t.db, a.tenantId, { page: 1, q: "%" })).total).toBe(1); // a literal %, not "everything"
    expect((await listRequests(t.db, a.tenantId, { page: 1, q: "'; drop table customers; --" })).total).toBe(0);
    expect((await listRequests(t.db, a.tenantId, { page: 1 }, { limit: 2 })).rows).toHaveLength(2);
    expect((await listRequests(t.db, a.tenantId, { page: 9 })).rows).toHaveLength(0);
  });

  it("feedback lists carry the AI fields to the owner, and the admin list masks phone numbers", async () => {
    const { tenantId } = await make("feedback");
    const req = await seedRequest(t, tenantId, { name: "Pat Customer", status: "escalated", job: false });
    await t.owner.query("insert into escalations (tenant_id, request_id, note, ai_summary, urgency, suggested_reply, ai_source, owner_alert_status) values ($1, $2, 'Overcharged', 'Billing dispute.', 'high', 'Sorry about that.', 'rule-based', 'sent')", [tenantId, req.requestId]);
    await t.owner.query("insert into message_sends (tenant_id, request_id, send_key, template, status) values ($1, $2, $3, 'tpl', 'unknown')", [tenantId, req.requestId, `req:${req.requestId}:1`]);

    const mine = await listFeedback(t.db, tenantId, 1);
    expect(mine.rows[0]).toMatchObject({ name: "Pat Customer", phone: req.phone, summary: "Billing dispute.", urgency: "high", reply: "Sorry about that.", alertStatus: "sent" });
    const theirs = await adminFeedback(admin(), 1, tenantId);
    expect(theirs.rows[0].phone).not.toBe(req.phone);
    expect(theirs.rows[0].phone).toContain("•");
    const messages = await adminMessages(admin(), 1, tenantId, "unknown");
    expect(messages.rows[0].phone).toContain("•");
    expect(messages.total).toBe(1);
    expect((await adminAudit(admin(), 1, tenantId)).total).toBeGreaterThan(0);
    expect((await adminTenants(admin())).some((x) => x.id === tenantId)).toBe(true);
    expect((await adminHealth(admin())).unknownSends).toBeGreaterThanOrEqual(1);
    expect((await adminMessages(admin(), 1, "not-a-uuid")).total).toBeGreaterThanOrEqual(1); // a bad filter is ignored, not injected
  });
});
