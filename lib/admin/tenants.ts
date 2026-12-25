import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { log } from "@/lib/log";
import { createInvite, type Role } from "@/lib/auth/invites";
import { encryptSecret, CURRENT_KEY_VERSION } from "@/lib/crypto/secrets";
import { memberships, tenants, tenantSettings, tenantSources, tenantWhatsapp, users } from "@/lib/db/schema";
import { withTenant, type Db } from "@/lib/db/tenant";
import { newSourceCredentials } from "@/lib/intake/credentials";
import { ensureDefaultSources, type Queryable } from "@/lib/intake/sources";

/**
 * What a super admin can do to a business. All of it runs on the admin connection, after requireAdmin() checked the
 * session, and every change writes an audit line naming the admin. Secrets (the WhatsApp token, a webhook secret) are
 * shown once and never again: only a hash or ciphertext is stored, and neither goes into the audit log.
 */

export const adminActor = (userId: string) => `admin:${userId}`;

export async function createTenant(db: Db, pool: Queryable, name: string, actor: string): Promise<{ tenantId: string; webhookKey?: string; webhookSecret?: string }> {
  const clean = name.trim().replace(/\s+/g, " ");
  if (clean.length < 2 || clean.length > 80) throw new Error("Give the business a name of 2 to 80 characters.");
  const [tenant] = await db.insert(tenants).values({ name: clean }).returning({ id: tenants.id });
  // These steps are not one transaction (the sources go through the plain pool), so a failure part way through removes
  // the business again rather than leaving half of one behind.
  try {
    await withTenant(db, tenant.id, async (tx) => {
      await tx.insert(tenantSettings).values({ tenantId: tenant.id });
      await audit(tx, tenant.id, actor, "tenant.created", "tenant", tenant.id, { name: clean });
    });
    const sources = await ensureDefaultSources(pool, tenant.id);
    return { tenantId: tenant.id, webhookKey: sources.webhookKey, webhookSecret: sources.webhookSecret };
  } catch (error) {
    await db.execute(sql`select admin_delete_tenant(${tenant.id}::uuid)`).catch(() => log("error", "half-created business left behind", { tenantId: tenant.id }));
    throw error;
  }
}

export async function setTenantStatus(db: Db, tenantId: string, status: "active" | "paused", actor: string): Promise<void> {
  await db.update(tenants).set({ status }).where(eq(tenants.id, tenantId));
  await withTenant(db, tenantId, (tx) => audit(tx, tenantId, actor, `tenant.${status === "paused" ? "paused" : "resumed"}`, "tenant", tenantId));
}

/** Renames a business. */
export async function renameTenant(db: Db, tenantId: string, name: string, actor: string): Promise<SaveResult> {
  const clean = name.trim().replace(/\s+/g, " ");
  if (clean.length < 2 || clean.length > 80) return { ok: false, error: "Give the business a name of 2 to 80 characters." };
  const rows = await db.update(tenants).set({ name: clean }).where(eq(tenants.id, tenantId)).returning({ id: tenants.id });
  if (!rows.length) return { ok: false, error: "No such business." };
  await withTenant(db, tenantId, (tx) => audit(tx, tenantId, actor, "tenant.renamed", "tenant", tenantId, { name: clean }));
  return { ok: true };
}

/**
 * Deletes a business and everything it owns, and the people who belonged only to it. It cannot be undone. The caller must
 * pass the business's exact name, so a stray click or a stale page cannot remove the wrong one.
 */
export async function deleteTenant(db: Db, tenantId: string, typedName: string, actor: string): Promise<SaveResult> {
  const [tenant] = await db.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, tenantId));
  if (!tenant) return { ok: false, error: "No such business." };
  if (typedName.trim() !== tenant.name) return { ok: false, error: "The name you typed does not match. Nothing was deleted." };
  const result = await db.execute(sql`select admin_delete_tenant(${tenantId}::uuid) as n`);
  if (Number((result.rows[0] as { n: number } | undefined)?.n ?? 0) === 0) return { ok: false, error: "No such business." };
  // The business's own audit entries are gone with it, so the record of this deletion goes to the log.
  log("warn", "tenant deleted", { actor, tenantId, name: tenant.name });
  return { ok: true };
}

/** Deletes one person's account everywhere. Refuses to delete yourself or the last super admin. */
export async function deleteUser(db: Db, userId: string, actorUserId: string, tenantId?: string): Promise<SaveResult> {
  const actor = adminActor(actorUserId);
  if (tenantId) await withTenant(db, tenantId, (tx) => audit(tx, tenantId, actor, "member.deleted", "user", userId));
  try {
    const result = await db.execute(sql`select admin_delete_user(${userId}, ${actorUserId}) as email`);
    if (!(result.rows[0] as { email: string | null } | undefined)?.email) return { ok: false, error: "That person no longer exists." };
  } catch (error) {
    // The driver wraps the database's own message ("Failed query") around the one written in the function.
    const cause = error instanceof Error ? (error.cause as { message?: string } | undefined)?.message : undefined;
    const message = cause ?? (error instanceof Error ? error.message : "");
    if (/own account|last super admin/.test(message)) return { ok: false, error: message.replace(/^error: /i, "") };
    throw error;
  }
  log("warn", "user deleted", { actor, userId, tenantId: tenantId ?? null });
  return { ok: true };
}

/** Everyone with a super admin membership, and every other person with the business they belong to. */
export async function listPeople(db: Db) {
  return db
    .select({ userId: users.id, name: users.name, email: users.email, role: memberships.role, active: memberships.active, tenantId: memberships.tenantId, tenantName: tenants.name })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .leftJoin(tenants, eq(tenants.id, memberships.tenantId))
    .orderBy(memberships.role, users.email);
}

/** A link for another super admin. It works once and expires in 3 days. */
export async function inviteSuperAdmin(db: Db, email: string, actorUserId: string): Promise<{ ok: true; url: string; expiresAt: Date } | { ok: false; error: string }> {
  const parsed = z.string().trim().toLowerCase().email().max(200).safeParse(email);
  if (!parsed.success) return { ok: false, error: "Enter a valid email address." };
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, parsed.data));
  if (existing) return { ok: false, error: "That email already has an account." };
  const made = await createInvite(db, { kind: "invite", email: parsed.data, role: "super_admin", tenantId: null, createdBy: adminActor(actorUserId) });
  log("info", "super admin invited", { actor: adminActor(actorUserId) });
  return { ok: true, url: made.url, expiresAt: made.expiresAt };
}

const whatsappInput = z.object({
  mode: z.enum(["own", "disabled"]),
  clientTemplate: z.string().trim().max(512).regex(/^[a-z0-9_]*$/, "Template names use lowercase letters, digits and underscores.").default(""),
  alertTemplate: z.string().trim().max(512).regex(/^[a-z0-9_]*$/, "Template names use lowercase letters, digits and underscores.").default(""),
  replyTemplate: z.string().trim().max(512).regex(/^[a-z0-9_]*$/, "Template names use lowercase letters, digits and underscores.").default(""),
  resolvedTemplate: z.string().trim().max(512).regex(/^[a-z0-9_]*$/, "Template names use lowercase letters, digits and underscores.").default(""),
  phoneNumberId: z.string().trim().regex(/^\d*$/, "The phone number ID is digits only.").max(30).default(""),
  token: z.string().trim().max(1000).default(""),
});

export type SaveResult = { ok: true } | { ok: false; error: string };

export async function saveWhatsapp(db: Db, tenantId: string, raw: unknown, actor: string): Promise<SaveResult> {
  const parsed = whatsappInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const v = parsed.data;

  const existing = await withTenant(db, tenantId, async (tx) => (await tx.select({ enc: tenantWhatsapp.accessTokenEnc }).from(tenantWhatsapp).where(eq(tenantWhatsapp.tenantId, tenantId)))[0]);
  if (v.mode === "own") {
    if (!v.phoneNumberId) return { ok: false, error: "Own-number mode needs the phone number ID." };
    if (!v.token && !existing?.enc) return { ok: false, error: "Own-number mode needs the access token." };
  }
  // A blank token field keeps the saved one. It is never read back to the screen.
  const tokenEnc = v.token ? encryptSecret(v.token, tenantId, "whatsapp_access_token") : v.mode === "own" ? existing?.enc ?? null : null;
  const values = { senderMode: v.mode, clientTemplate: v.clientTemplate || null, alertTemplate: v.alertTemplate || null, replyTemplate: v.replyTemplate || null, resolvedTemplate: v.resolvedTemplate || null, phoneNumberId: v.mode === "own" ? v.phoneNumberId : null, accessTokenEnc: tokenEnc, keyVersion: CURRENT_KEY_VERSION, updatedAt: new Date() };

  await withTenant(db, tenantId, async (tx) => {
    await tx.insert(tenantWhatsapp).values({ tenantId, ...values }).onConflictDoUpdate({ target: tenantWhatsapp.tenantId, set: values });
    await audit(tx, tenantId, actor, "whatsapp.updated", "tenant_whatsapp", tenantId, { mode: v.mode, clientTemplate: v.clientTemplate || null, alertTemplate: v.alertTemplate || null, replyTemplate: v.replyTemplate || null, resolvedTemplate: v.resolvedTemplate || null, tokenChanged: Boolean(v.token) });
  });
  return { ok: true };
}

/** Gives a webhook or sheet source a new secret. The old one stops working at once. Returned once, never stored in plain text. */
export async function rotateSourceSecret(db: Db, tenantId: string, sourceId: string, actor: string): Promise<{ secret: string; publicKey: string } | null> {
  const creds = newSourceCredentials();
  return withTenant(db, tenantId, async (tx) => {
    const [source] = await tx
      .update(tenantSources)
      .set({ secretHash: creds.secretHash })
      .where(and(eq(tenantSources.tenantId, tenantId), eq(tenantSources.id, sourceId), inArray(tenantSources.type, ["webhook", "sheet"])))
      .returning({ publicKey: tenantSources.publicKey });
    if (!source) return null;
    await audit(tx, tenantId, actor, "source.secret_rotated", "tenant_source", sourceId);
    return { secret: creds.secret, publicKey: source.publicKey };
  });
}

const sourceInput = z.object({
  enabled: z.boolean(),
  fieldMapping: z.record(z.string().max(40), z.string().max(200)).default({}),
  triggerRule: z.object({ acceptAll: z.boolean().optional(), anyOf: z.array(z.string().max(80)).max(30).optional(), path: z.string().max(200).optional() }).strict().default({}),
});

export async function saveSource(db: Db, tenantId: string, sourceId: string, raw: unknown, actor: string): Promise<SaveResult> {
  const parsed = sourceInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const v = parsed.data;
  const allowedFields = new Set(["externalId", "name", "phone", "service", "event", "timestamp"]);
  for (const key of Object.keys(v.fieldMapping)) if (!allowedFields.has(key)) return { ok: false, error: `Unknown field "${key}" in the mapping.` };

  const changed = await withTenant(db, tenantId, async (tx) => {
    const rows = await tx.update(tenantSources).set({ enabled: v.enabled, fieldMapping: v.fieldMapping, triggerRule: v.triggerRule }).where(and(eq(tenantSources.tenantId, tenantId), eq(tenantSources.id, sourceId))).returning({ id: tenantSources.id });
    if (rows.length) await audit(tx, tenantId, actor, "source.updated", "tenant_source", sourceId, { enabled: v.enabled, mapping: v.fieldMapping, trigger: v.triggerRule });
    return rows.length;
  });
  return changed ? { ok: true } : { ok: false, error: "No such source." };
}

const inviteInput = z.object({ email: z.string().trim().toLowerCase().email().max(200), role: z.enum(["owner", "staff"]) });

/** A link for a new owner or staff member of this business. Returned once; only its hash is stored. */
export async function inviteMember(db: Db, tenantId: string, raw: unknown, actor: string): Promise<{ ok: true; url: string; expiresAt: Date } | { ok: false; error: string }> {
  const parsed = inviteInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Enter a valid email address." };
  const made = await withTenant(db, tenantId, async (tx) => {
    const invite = await createInvite(tx, { kind: "invite", email: parsed.data.email, role: parsed.data.role as Role, tenantId, createdBy: actor });
    await audit(tx, tenantId, actor, "invite.created", "invite", null, { email: parsed.data.email, role: parsed.data.role });
    return invite;
  });
  return { ok: true, url: made.url, expiresAt: made.expiresAt };
}

/** A link that lets an existing member of this business choose a new password. */
export async function resetLinkFor(db: Db, tenantId: string, userId: string, actor: string): Promise<{ ok: true; url: string; expiresAt: Date } | { ok: false; error: string }> {
  const member = await withTenant(db, tenantId, async (tx) => {
    const [row] = await tx.select({ userId: memberships.userId, role: memberships.role }).from(memberships).where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId)));
    return row;
  });
  if (!member) return { ok: false, error: "That person is not a member of this business." };
  const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId));
  if (!user) return { ok: false, error: "That person has no account." };
  const made = await withTenant(db, tenantId, async (tx) => {
    const link = await createInvite(tx, { kind: "reset", email: user.email, role: member.role, tenantId, userId, createdBy: actor, ttlHours: 24 });
    await audit(tx, tenantId, actor, "reset.created", "user", userId);
    return link;
  });
  return { ok: true, url: made.url, expiresAt: made.expiresAt };
}

export async function setMemberActive(db: Db, tenantId: string, userId: string, active: boolean, actor: string): Promise<void> {
  await withTenant(db, tenantId, async (tx) => {
    const rows = await tx.update(memberships).set({ active }).where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId))).returning({ id: memberships.id });
    if (rows.length) await audit(tx, tenantId, actor, active ? "member.enabled" : "member.disabled", "user", userId);
  });
}
