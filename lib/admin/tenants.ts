import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { audit } from "@/lib/audit";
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
  await withTenant(db, tenant.id, async (tx) => {
    await tx.insert(tenantSettings).values({ tenantId: tenant.id });
    await audit(tx, tenant.id, actor, "tenant.created", "tenant", tenant.id, { name: clean });
  });
  const sources = await ensureDefaultSources(pool, tenant.id);
  return { tenantId: tenant.id, webhookKey: sources.webhookKey, webhookSecret: sources.webhookSecret };
}

export async function setTenantStatus(db: Db, tenantId: string, status: "active" | "paused", actor: string): Promise<void> {
  await db.update(tenants).set({ status }).where(eq(tenants.id, tenantId));
  await withTenant(db, tenantId, (tx) => audit(tx, tenantId, actor, `tenant.${status === "paused" ? "paused" : "resumed"}`, "tenant", tenantId));
}

const whatsappInput = z.object({
  mode: z.enum(["shared", "own", "disabled"]),
  clientTemplate: z.string().trim().max(512).regex(/^[a-z0-9_]*$/, "Template names use lowercase letters, digits and underscores.").default(""),
  alertTemplate: z.string().trim().max(512).regex(/^[a-z0-9_]*$/, "Template names use lowercase letters, digits and underscores.").default(""),
  phoneNumberId: z.string().trim().regex(/^\d*$/, "The phone number ID is digits only.").max(30).default(""),
  token: z.string().trim().max(1000).default(""),
});

export type SaveResult = { ok: true } | { ok: false; error: string };

export async function saveWhatsapp(db: Db, tenantId: string, raw: unknown, actor: string): Promise<SaveResult> {
  const parsed = whatsappInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const v = parsed.data;

  const existing = await withTenant(db, tenantId, async (tx) => (await tx.select({ enc: tenantWhatsapp.accessTokenEnc }).from(tenantWhatsapp))[0]);
  if (v.mode === "own") {
    if (!v.phoneNumberId) return { ok: false, error: "Own-number mode needs the phone number ID." };
    if (!v.token && !existing?.enc) return { ok: false, error: "Own-number mode needs the access token." };
  }
  // A blank token field keeps the saved one. It is never read back to the screen.
  const tokenEnc = v.token ? encryptSecret(v.token, tenantId, "whatsapp_access_token") : v.mode === "own" ? existing?.enc ?? null : null;
  const values = { senderMode: v.mode, clientTemplate: v.clientTemplate || null, alertTemplate: v.alertTemplate || null, phoneNumberId: v.mode === "own" ? v.phoneNumberId : null, accessTokenEnc: tokenEnc, keyVersion: CURRENT_KEY_VERSION, updatedAt: new Date() };

  await withTenant(db, tenantId, async (tx) => {
    await tx.insert(tenantWhatsapp).values({ tenantId, ...values }).onConflictDoUpdate({ target: tenantWhatsapp.tenantId, set: values });
    await audit(tx, tenantId, actor, "whatsapp.updated", "tenant_whatsapp", tenantId, { mode: v.mode, clientTemplate: v.clientTemplate || null, alertTemplate: v.alertTemplate || null, tokenChanged: Boolean(v.token) });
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
      .where(and(eq(tenantSources.id, sourceId), inArray(tenantSources.type, ["webhook", "sheet"])))
      .returning({ publicKey: tenantSources.publicKey });
    if (!source) return null;
    await audit(tx, tenantId, actor, "source.secret_rotated", "tenant_source", sourceId);
    return { secret: creds.secret, publicKey: source.publicKey };
  });
}

const sourceInput = z.object({
  enabled: z.boolean(),
  defaultCountry: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Use a two-letter country code such as IN."),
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
    const rows = await tx.update(tenantSources).set({ enabled: v.enabled, defaultCountry: v.defaultCountry, fieldMapping: v.fieldMapping, triggerRule: v.triggerRule }).where(eq(tenantSources.id, sourceId)).returning({ id: tenantSources.id });
    if (rows.length) await audit(tx, tenantId, actor, "source.updated", "tenant_source", sourceId, { enabled: v.enabled, defaultCountry: v.defaultCountry, mapping: v.fieldMapping, trigger: v.triggerRule });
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
    const [row] = await tx.select({ userId: memberships.userId, role: memberships.role }).from(memberships).where(eq(memberships.userId, userId));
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
    const rows = await tx.update(memberships).set({ active }).where(eq(memberships.userId, userId)).returning({ id: memberships.id });
    if (rows.length) await audit(tx, tenantId, actor, active ? "member.enabled" : "member.disabled", "user", userId);
  });
}
