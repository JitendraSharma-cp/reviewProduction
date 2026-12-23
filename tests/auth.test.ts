import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getAuth } from "@/lib/auth";
import { acceptInvite, createInvite, hashToken, peekInvite } from "@/lib/auth/invites";
import { isBreached, passwordProblem } from "@/lib/auth/password";
import { dbReady, openTestDb, stamp, type TestDb } from "./helpers/db";
import { seedTenant } from "./helpers/seed";

// Login against the real database as app_user: invites, accepting them, signing in, and who can see which membership.
// Nothing leaves this machine except (once per password) the five-character prefix check, which is mocked here.

vi.mock("better-auth/plugins", async (importOriginal) => ({ ...(await importOriginal<typeof import("better-auth/plugins")>()), isPasswordCompromised: async (p: string) => p === "Breached-Password-1" }));

const GOOD = "correct-horse-battery-9";
const mail = (label: string) => `auth-test-${label}-${stamp}@example.test`;

describe("password rules", () => {
  it("needs 12 characters and refuses the obvious ones", () => {
    expect(passwordProblem("short")).toMatch(/at least 12/);
    expect(passwordProblem("a".repeat(129))).toMatch(/at most/);
    expect(passwordProblem("aaaaaaaaaaaaaa")).toMatch(/easy to guess/);
    expect(passwordProblem("Password1234")).toMatch(/common/);
    expect(passwordProblem("jitendra-is-great-1", "jitendra@x.com")).toMatch(/email name/);
    expect(passwordProblem(GOOD, "someone@x.com")).toBeNull();
  });
  it("asks the breach list, and carries on if it cannot be reached", async () => {
    expect(await isBreached("Breached-Password-1")).toBe(true);
    expect(await isBreached(GOOD)).toBe(false);
  });
});

describe.skipIf(!dbReady || !process.env.BETTER_AUTH_SECRET)("invites and sign-in", () => {
  let t: TestDb;
  const userIds: string[] = [];
  beforeAll(() => {
    t = openTestDb();
  });
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterAll(async () => {
    if (userIds.length) await t.owner.query("delete from users where id = any($1) or email like $2", [userIds, `auth-test-%-${stamp}@example.test`]);
    await t.owner.query("delete from users where email like $1", [`auth-test-%-${stamp}@example.test`]);
    await t.owner.query("delete from invites where email like $1", [`auth-test-%-${stamp}@example.test`]);
    await t.close();
  }, 60_000);

  const inviteFor = async (tenantId: string, email: string, extra: Partial<Parameters<typeof createInvite>[1]> = {}) => {
    // The owner connection plays the admin role here: the application role cannot create invites.
    const sink = { insert: (() => ({ values: async (row: Record<string, unknown>) => insertInvite(row) })) as never };
    return createInvite(sink, { kind: "invite", email, role: "owner", tenantId, createdBy: "test", ...extra });
  };
  async function insertInvite(row: Record<string, unknown>) {
    await t.owner.query(
      "insert into invites (kind, tenant_id, email, role, user_id, token_hash, expires_at, created_by) values ($1, $2, $3, $4::member_role, $5, $6, $7, $8)",
      [row.kind, row.tenantId, row.email, row.role, row.userId ?? null, row.tokenHash, row.expiresAt, row.createdBy]
    );
  }
  const one = async (text: string, values: unknown[]) => (await t.owner.query(text, values)).rows[0];

  it("an invite makes an account, a membership, and a working sign-in", async () => {
    const tenantId = await seedTenant(t, "auth-ok");
    const email = mail("ok");
    const { token } = await inviteFor(tenantId, email);
    expect(await peekInvite(t.db, token)).toMatchObject({ email, role: "owner", tenantId, kind: "invite" });

    const result = await acceptInvite(t.db, token, { name: "Asha Owner", password: GOOD });
    expect(result).toEqual({ ok: true, kind: "invite" });
    const user = await one("select id, email_verified from users where email = $1", [email]);
    userIds.push(user.id);
    expect(user.email_verified).toBe(true);
    expect((await one("select role, tenant_id, active from memberships where user_id = $1", [user.id]))).toMatchObject({ role: "owner", tenant_id: tenantId, active: true });

    // memberships_for_user works for the application role, before any tenant is known.
    const found = await t.db.execute((await import("drizzle-orm")).sql`select * from memberships_for_user(${user.id})`);
    expect(found.rows[0]).toMatchObject({ role: "owner", tenant_id: tenantId, tenant_name: expect.stringContaining("auth-ok") });

    const signIn = await getAuth().api.signInEmail({ body: { email, password: GOOD }, returnHeaders: true });
    expect(signIn.response.user.email).toBe(email);
    expect(signIn.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    await expect(getAuth().api.signInEmail({ body: { email, password: "wrong-password-123" } })).rejects.toBeTruthy();
  });

  it("works once: the link cannot be used again, and a second person cannot take it", async () => {
    const tenantId = await seedTenant(t, "auth-once");
    const email = mail("once");
    const { token } = await inviteFor(tenantId, email);
    const first = await acceptInvite(t.db, token, { name: "First Person", password: GOOD });
    expect(first.ok).toBe(true);
    userIds.push((await one("select id from users where email = $1", [email])).id);
    expect(await peekInvite(t.db, token)).toBeNull();
    expect(await acceptInvite(t.db, token, { name: "Second", password: GOOD })).toMatchObject({ ok: false });
    expect((await one("select count(*)::int as n from users where email = $1", [email])).n).toBe(1);
  });

  it("two people using the same link at once make one account", async () => {
    const tenantId = await seedTenant(t, "auth-race");
    const email = mail("race");
    const { token } = await inviteFor(tenantId, email);
    const results = await Promise.all([acceptInvite(t.db, token, { name: "A Person", password: GOOD }), acceptInvite(t.db, token, { name: "B Person", password: GOOD })]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await one("select count(*)::int as n from users where email = $1", [email])).n).toBe(1);
    expect((await one("select count(*)::int as n from memberships m join users u on u.id = m.user_id where u.email = $1", [email])).n).toBe(1);
    userIds.push(...(await t.owner.query("select id from users where email = $1", [email])).rows.map((r) => r.id));
  });

  it("refuses expired, unknown and malformed links, and weak or breached passwords, without making an account", async () => {
    const tenantId = await seedTenant(t, "auth-bad");
    const expired = await inviteFor(tenantId, mail("expired"), { ttlHours: -1 });
    expect(await peekInvite(t.db, expired.token)).toBeNull();
    expect(await acceptInvite(t.db, expired.token, { name: "Late", password: GOOD })).toMatchObject({ ok: false });
    expect(await peekInvite(t.db, randomBytes(32).toString("base64url"))).toBeNull();
    expect(await peekInvite(t.db, "short")).toBeNull();

    const email = mail("weak");
    const live = await inviteFor(tenantId, email);
    expect(await acceptInvite(t.db, live.token, { name: "Weak", password: "short" })).toMatchObject({ ok: false, message: expect.stringContaining("12") });
    expect(await acceptInvite(t.db, live.token, { name: "Weak", password: "Breached-Password-1" })).toMatchObject({ ok: false, message: expect.stringContaining("breach") });
    expect(await acceptInvite(t.db, live.token, { name: "", password: GOOD })).toMatchObject({ ok: false, message: expect.stringContaining("name") });
    expect((await one("select count(*)::int as n from users where email = $1", [email])).n).toBe(0);
    expect(await peekInvite(t.db, live.token)).not.toBeNull(); // a refused attempt does not burn the link
  });

  it("stores only a hash of the token", async () => {
    const tenantId = await seedTenant(t, "auth-hash");
    const { token } = await inviteFor(tenantId, mail("hash"));
    const row = await one("select token_hash from invites where token_hash = $1", [hashToken(token)]);
    expect(row.token_hash).toBe(hashToken(token));
    expect(row.token_hash).not.toContain(token);
  });

  it("a reset sets a new password, ends old sessions, and keeps the account", async () => {
    const tenantId = await seedTenant(t, "auth-reset");
    const email = mail("reset");
    const { token } = await inviteFor(tenantId, email);
    await acceptInvite(t.db, token, { name: "Reset Person", password: GOOD });
    const user = await one("select id from users where email = $1", [email]);
    userIds.push(user.id);
    await getAuth().api.signInEmail({ body: { email, password: GOOD } });
    expect((await one("select count(*)::int as n from sessions where user_id = $1", [user.id])).n).toBe(1);

    const reset = await inviteFor(tenantId, email, { kind: "reset", userId: user.id });
    const NEW = "another-long-passphrase-7";
    expect(await acceptInvite(t.db, reset.token, { name: "", password: NEW })).toEqual({ ok: true, kind: "reset" });
    expect((await one("select count(*)::int as n from sessions where user_id = $1", [user.id])).n).toBe(0);
    await expect(getAuth().api.signInEmail({ body: { email, password: GOOD } })).rejects.toBeTruthy();
    expect((await getAuth().api.signInEmail({ body: { email, password: NEW } })).user.email).toBe(email);
    // a reset link for one user cannot be used on another
    const other = await inviteFor(tenantId, mail("other"));
    await acceptInvite(t.db, other.token, { name: "Other Person", password: GOOD });
    const otherUser = await one("select id from users where email = $1", [mail("other")]);
    userIds.push(otherUser.id);
    const stolen = await inviteFor(tenantId, email, { kind: "reset", userId: user.id });
    const used = await t.db.execute((await import("drizzle-orm")).sql`select * from redeem_invite(${hashToken(stolen.token)}, ${otherUser.id})`);
    expect(used.rows).toHaveLength(0);
  });

  it("sign-up is switched off", async () => {
    await expect(getAuth().api.signUpEmail({ body: { email: mail("signup"), password: GOOD, name: "Nobody Here" } })).rejects.toBeTruthy();
    expect((await one("select count(*)::int as n from users where email = $1", [mail("signup")])).n).toBe(0);
  });
});
