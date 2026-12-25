import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deleteTenant, deleteUser, inviteSuperAdmin, listPeople, renameTenant, resetLinkFor, rotateSourceSecret, saveSource, saveWhatsapp, setMemberActive } from "@/lib/admin/tenants";
import { adminAudit, adminEvents, adminFeedback, adminMessages, adminTenantJobs } from "@/lib/dashboard/queries";
import { featureAccess } from "@/lib/dashboard/context";
import { connectSheet } from "@/lib/dashboard/sheet";
import { LOCKED_MESSAGE } from "@/lib/intake/sources";
import { quickAdd } from "@/lib/intake/quickadd";
import { releaseHeldRequests } from "@/lib/requests";
import { saveSettings, setSending } from "@/lib/settings";
import { adminReady, openTestDb, stamp, type TestDb } from "./helpers/db";
import { seedRequest, seedTenant } from "./helpers/seed";

// What the super admin connection can do to one business must never touch another. The admin role is allowed to read
// everything, so a query that forgets to name the business silently works on all of them: these tests run the real admin
// functions against two businesses at once and check that the other one is left exactly as it was.

describe.skipIf(!adminReady)("super admin actions stay inside one business", () => {
  let t: TestDb;
  let a: string;
  let b: string;
  let userA: string;
  let userB: string;
  let adminUser: string;
  let sourceB: string;
  const actor = "admin:test";
  const one = async (query: string, params: unknown[] = []) => (await t.owner.query(query, params)).rows[0];

  beforeAll(async () => {
    t = openTestDb();
    a = await seedTenant(t, "scope-a", { sending: false, mode: "none" });
    b = await seedTenant(t, "scope-b", { sending: false, mode: "none" });
    userA = `am-a-${stamp}`;
    userB = `am-b-${stamp}`;
    adminUser = `am-admin-${stamp}`;
    for (const [id, tenant, role] of [[userA, a, "owner"], [userB, b, "owner"], [adminUser, null, "super_admin"]] as const) {
      await t.owner.query("insert into users (id, name, email) values ($1, $2, $3)", [id, id, `${id}@example.test`]);
      await t.owner.query("insert into memberships (user_id, tenant_id, role) values ($1, $2, $3)", [id, tenant, role]);
    }
    await t.owner.query("insert into tenant_sources (tenant_id, type, name, public_key, secret_hash) values ($1, 'webhook', 'Webhook', $2, 'x')", [b, `am-key-${stamp}`]);
    sourceB = (await one("select id from tenant_sources where tenant_id = $1", [b])).id;
  });
  afterAll(async () => {
    await t.owner.query("delete from users where id = any($1)", [[userA, userB, adminUser]]);
    await t.owner.query("delete from invites where email like $1", [`%${stamp}%`]);
    await t.close();
  }, 60_000);

  it("turning sending on for one business releases only its own held requests", async () => {
    const held = await seedRequest(t, b, { status: "held", job: false });
    await saveSettings(t.adminDb!, a, { placeId: "ChIJk-6QF66bXjkRJhE1lPArl4U", ownerPhone: "", delaySeconds: 300 }, actor, { maxDelaySeconds: 6000 });
    expect(await setSending(t.adminDb!, a, true, actor)).toEqual({ ok: true, released: 0 });
    expect((await one("select status from review_requests where id = $1", [held.requestId])).status).toBe("held");
    expect((await one("select sending_enabled, google_place_id from tenant_settings where tenant_id = $1", [b]))).toEqual({ sending_enabled: false, google_place_id: null });
    expect(await releaseHeldRequests(t.adminDb!, a, 0, actor)).toBe(0);
  });

  it("a person of another business cannot be reached through this business", async () => {
    expect(await resetLinkFor(t.adminDb!, a, userB, actor)).toMatchObject({ ok: false });
    await setMemberActive(t.adminDb!, a, userB, false, actor);
    expect((await one("select active from memberships where user_id = $1", [userB])).active).toBe(true);
  });

  it("another business's source cannot be changed or given a new secret through this business", async () => {
    expect(await rotateSourceSecret(t.adminDb!, a, sourceB, actor)).toBeNull();
    expect(await saveSource(t.adminDb!, a, sourceB, { enabled: false, fieldMapping: {}, triggerRule: {} }, actor)).toMatchObject({ ok: false });
    expect((await one("select enabled, secret_hash from tenant_sources where id = $1", [sourceB]))).toEqual({ enabled: true, secret_hash: "x" });
  });

  it("another business's WhatsApp token is never taken as this one's saved token", async () => {
    await t.owner.query("insert into tenant_whatsapp (tenant_id, sender_mode, phone_number_id, access_token_enc) values ($1, 'own', '111', 'other-tenants-ciphertext')", [b]);
    expect(await saveWhatsapp(t.adminDb!, a, { mode: "own", phoneNumberId: "222", clientTemplate: "review_buttons", token: "" }, actor)).toMatchObject({ ok: false, error: expect.stringContaining("token") });
  });

  it("the people list names the business of each person", async () => {
    const people = await listPeople(t.adminDb!);
    expect(people.find((p) => p.userId === userA)).toMatchObject({ tenantId: a, role: "owner" });
    expect(people.find((p) => p.userId === adminUser)).toMatchObject({ tenantId: null, role: "super_admin" });
  });

  it("each business tab lists only that business's rows", async () => {
    const jobsOfB = await seedRequest(t, b);
    const jobsOfA = await seedRequest(t, a);
    const seen = (await adminTenantJobs(t.adminDb!, b)).map((j) => j.tenantId);
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen)).toEqual(new Set([b]));
    expect((await adminTenantJobs(t.adminDb!, a)).every((j) => j.tenantId === a)).toBe(true);
    expect(await adminTenantJobs(t.adminDb!, "not-a-uuid")).toEqual([]);
    for (const page of [await adminEvents(t.adminDb!, 1, a), await adminMessages(t.adminDb!, 1, a), await adminFeedback(t.adminDb!, 1, a), await adminAudit(t.adminDb!, 1, a)]) {
      for (const row of page.rows) expect(JSON.stringify(row)).not.toContain(jobsOfB.requestId);
    }
    expect(jobsOfA.requestId).not.toBe(jobsOfB.requestId);
    expect((await adminAudit(t.adminDb!, 1, a)).rows.every((r) => r.tenant.includes("scope-a") || r.tenant === "Renamed Salon")).toBe(true);
  });

  it("a source the super admin turns off is locked for the business: shown as locked and refused with a clear message", async () => {
    const tenant = await seedTenant(t, "locks", { sending: false, mode: "none" });
    for (const [type, enabled] of [["quick_add", true], ["csv", false], ["sheet", false]] as const) {
      await t.owner.query("insert into tenant_sources (tenant_id, type, name, public_key, enabled) values ($1, $2, $3, $4, $5)", [tenant, type, `Test ${type}`, `lk-${type}-${stamp}`, enabled]);
    }
    expect(await featureAccess(t.db, tenant)).toEqual({ quick_add: true, csv: false, sheet: false });
    await expect(connectSheet(t.db, tenant, "user:o", { rotate: true })).rejects.toThrow(LOCKED_MESSAGE);

    await t.owner.query("update tenant_sources set enabled = false where tenant_id = $1 and type = 'quick_add'", [tenant]);
    expect((await featureAccess(t.db, tenant)).quick_add).toBe(false);
    await expect(quickAdd(t.db, tenant, { name: "Asha", phone: "919876543210" })).rejects.toThrow(LOCKED_MESSAGE);

    await t.owner.query("update tenant_sources set enabled = true where tenant_id = $1 and type in ('quick_add', 'sheet')", [tenant]);
    expect(await featureAccess(t.db, tenant)).toMatchObject({ quick_add: true, sheet: true });
    // A business with no Google Sheet source at all is locked too: only a super admin switching the source on opens it.
    const fresh = await seedTenant(t, "no-sheet-yet", { sending: false, mode: "none" });
    expect((await featureAccess(t.db, fresh)).sheet).toBe(false);
    await expect(connectSheet(t.db, fresh, "user:o")).rejects.toThrow(LOCKED_MESSAGE);
  });

  it("renames a business and refuses a bad name", async () => {
    expect(await renameTenant(t.adminDb!, a, "  Renamed   Salon ", actor)).toEqual({ ok: true });
    expect((await one("select name from tenants where id = $1", [a])).name).toBe("Renamed Salon");
    expect(await renameTenant(t.adminDb!, a, "x", actor)).toMatchObject({ ok: false });
    expect((await one("select name from tenants where id = $1", [b])).name).toContain("scope-b");
  });

  it("the application role cannot call the delete functions", async () => {
    await expect(t.db.execute(sql`select admin_delete_tenant(${a}::uuid)`)).rejects.toThrow();
    await expect(t.db.execute(sql`select admin_delete_user(${userA}, 'x')`)).rejects.toThrow();
  });

  it("a person is deleted with their sessions, and you cannot delete yourself or the last super admin", async () => {
    const person = `am-p-${stamp}`;
    await t.owner.query("insert into users (id, name, email) values ($1, 'P', $2)", [person, `${person}@example.test`]);
    await t.owner.query("insert into memberships (user_id, tenant_id, role) values ($1, $2, 'staff')", [person, a]);
    await t.owner.query("insert into sessions (id, expires_at, token, user_id) values ($1, now() + interval '1 day', $2, $3)", [person, randomBytes(8).toString("hex"), person]);
    expect(await deleteUser(t.adminDb!, person, adminUser, a)).toEqual({ ok: true });
    expect((await t.owner.query("select 1 from users where id = $1", [person])).rowCount).toBe(0);
    expect((await t.owner.query("select 1 from sessions where user_id = $1", [person])).rowCount).toBe(0);
    expect((await t.owner.query("select 1 from memberships where user_id = $1", [person])).rowCount).toBe(0);
    expect(await deleteUser(t.adminDb!, person, adminUser, a)).toMatchObject({ ok: false });
    expect(await deleteUser(t.adminDb!, adminUser, adminUser)).toMatchObject({ ok: false, error: expect.stringContaining("own account") });
    // The only super admin cannot be removed by someone else either (the guard counts active super admins).
    const others = (await t.owner.query("select user_id from memberships where role = 'super_admin' and user_id <> $1", [adminUser])).rows.length;
    if (others === 0) expect(await deleteUser(t.adminDb!, adminUser, "someone-else")).toMatchObject({ ok: false, error: expect.stringContaining("last super admin") });
    expect((await one("select count(*)::int as n from audit_log where tenant_id = $1 and action = 'member.deleted'", [a])).n).toBeGreaterThanOrEqual(1);
  });

  it("invites another super admin once, and not for an email that already has an account", async () => {
    const email = `am-new-${stamp}@example.test`;
    const made = await inviteSuperAdmin(t.adminDb!, email, adminUser);
    expect(made).toMatchObject({ ok: true });
    expect((await one("select role, tenant_id from invites where email = $1", [email]))).toEqual({ role: "super_admin", tenant_id: null });
    expect(await inviteSuperAdmin(t.adminDb!, `${userA}@example.test`, adminUser)).toMatchObject({ ok: false });
    expect(await inviteSuperAdmin(t.adminDb!, "nope", adminUser)).toMatchObject({ ok: false });
  });

  it("deleting a business needs its exact name, removes everything it owns and the people only it had, and leaves others alone", async () => {
    const doomed = await seedTenant(t, "doomed", { sending: false, mode: "own" });
    const keeper = await seedTenant(t, "keeper", { sending: false, mode: "own" });
    const lone = `am-lone-${stamp}`;
    await t.owner.query("insert into users (id, name, email) values ($1, 'Lone', $2)", [lone, `${lone}@example.test`]);
    await t.owner.query("insert into memberships (user_id, tenant_id, role) values ($1, $2, 'owner')", [lone, doomed]);
    await t.owner.query("insert into invites (kind, tenant_id, email, role, token_hash, expires_at, created_by) values ('invite', $1, $2, 'staff', $3, now() + interval '1 day', 'test')", [doomed, `inv-${stamp}@example.test`, randomBytes(8).toString("hex")]);
    await seedRequest(t, doomed);
    await seedRequest(t, keeper);
    const name = (await one("select name from tenants where id = $1", [doomed])).name as string;

    expect(await deleteTenant(t.adminDb!, doomed, "wrong name", actor)).toMatchObject({ ok: false, error: expect.stringContaining("does not match") });
    expect((await t.owner.query("select 1 from tenants where id = $1", [doomed])).rowCount).toBe(1);
    expect(await deleteTenant(t.adminDb!, doomed, ` ${name} `, actor)).toEqual({ ok: true });

    for (const table of ["tenants", "tenant_settings", "tenant_whatsapp", "customers", "review_requests", "jobs", "invites", "memberships", "audit_log"]) {
      const column = table === "tenants" ? "id" : "tenant_id";
      expect((await t.owner.query(`select 1 from ${table} where ${column} = $1`, [doomed])).rowCount, table).toBe(0);
    }
    expect((await t.owner.query("select 1 from users where id = $1", [lone])).rowCount).toBe(0);
    expect((await t.owner.query("select 1 from users where id = any($1)", [[userA, userB, adminUser]])).rowCount).toBe(3);
    expect((await one("select count(*)::int as n from review_requests where tenant_id = $1", [keeper])).n).toBe(1);
    expect(await deleteTenant(t.adminDb!, doomed, name, actor)).toMatchObject({ ok: false });
  });
});
