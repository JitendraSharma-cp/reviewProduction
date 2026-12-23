import { createHash, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { getAuth } from "@/lib/auth";
import { isBreached, passwordProblem } from "@/lib/auth/password";
import { invites } from "@/lib/db/schema";
import type { Db } from "@/lib/db/tenant";
import { loadOnly } from "@/lib/env";
import { log } from "@/lib/log";

/**
 * One-time links that let a person set a password. An invite makes the account (and its membership) when it is used; a
 * reset sets a new password on an existing account and ends its sessions. The link carries 256 random bits and only
 * its SHA-256 is stored. A link works once, expires, and says nothing about whether an email has an account.
 */

export type InviteKind = "invite" | "reset";
export type Role = "super_admin" | "owner" | "staff";

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export interface NewInvite {
  kind: InviteKind;
  email: string;
  role: Role;
  tenantId: string | null;
  userId?: string | null;
  createdBy: string;
  /** How long the link works. */
  ttlHours?: number;
}

/** Stores an invite and returns the one link to give to the person. Call with a connection allowed to insert (admin or owner role). */
export async function createInvite(db: Pick<Db, "insert">, input: NewInvite): Promise<{ token: string; url: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + (input.ttlHours ?? 72) * 60 * 60 * 1000);
  await db.insert(invites).values({
    kind: input.kind,
    email: input.email.trim().toLowerCase(),
    role: input.role,
    tenantId: input.tenantId,
    userId: input.userId ?? null,
    tokenHash: hashToken(token),
    expiresAt,
    createdBy: input.createdBy,
  });
  return { token, url: inviteUrl(token), expiresAt };
}

export function inviteUrl(token: string): string {
  const base = (loadOnly(["APP_BASE_URL"]).APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
  return `${base}/accept/${token}`;
}

export interface InviteInfo {
  id: string;
  kind: InviteKind;
  tenantId: string | null;
  tenantName: string | null;
  email: string;
  role: Role;
  userId: string | null;
}

/** The invite behind a link, if it is still usable. */
export async function peekInvite(db: Db, token: string): Promise<InviteInfo | null> {
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) return null;
  const found = await db.execute(sql`select * from peek_invite(${hashToken(token)})`);
  const row = found.rows[0] as { id: string; kind: InviteKind; tenant_id: string | null; tenant_name: string | null; email: string; role: Role; user_id: string | null; expires_at: Date; used_at: Date | null } | undefined;
  if (!row || row.used_at || new Date(row.expires_at).getTime() <= Date.now()) return null;
  return { id: row.id, kind: row.kind, tenantId: row.tenant_id, tenantName: row.tenant_name, email: row.email, role: row.role, userId: row.user_id };
}

export type AcceptResult = { ok: true; kind: InviteKind } | { ok: false; message: string };

export async function acceptInvite(db: Db, token: string, input: { name: string; password: string }): Promise<AcceptResult> {
  const invalid: AcceptResult = { ok: false, message: "This link is not valid or has expired. Ask for a new one." };
  const info = await peekInvite(db, token);
  if (!info) return invalid;

  const problem = passwordProblem(input.password, info.email);
  if (problem) return { ok: false, message: problem };
  if (await isBreached(input.password)) return { ok: false, message: "That password appears in a public data breach. Please choose another." };
  const name = input.name.trim().slice(0, 80);
  if (info.kind === "invite" && name.length < 2) return { ok: false, message: "Please enter your name." };

  const ctx = await (await getAuth()).$context;
  const hash = await ctx.password.hash(input.password);
  const tokenHash = hashToken(token);

  if (info.kind === "reset") {
    if (!info.userId) return invalid;
    const used = await db.execute(sql`select * from redeem_invite(${tokenHash}, ${info.userId})`);
    if (!used.rows[0]) return invalid;
    await ctx.internalAdapter.updatePassword(info.userId, hash);
    await ctx.internalAdapter.deleteUserSessions(info.userId);
    return { ok: true, kind: "reset" };
  }

  if (await ctx.internalAdapter.findUserByEmail(info.email)) return { ok: false, message: "An account with this email already exists. Ask for a password reset link instead." };
  const user = await ctx.internalAdapter.createUser({ email: info.email, name, emailVerified: true }, { method: "email-password" });
  try {
    await ctx.internalAdapter.linkAccount({ userId: user.id, providerId: "credential", accountId: user.id, password: hash });
    const used = await db.execute(sql`select * from redeem_invite(${tokenHash}, ${user.id})`);
    if (!used.rows[0]) throw new Error("invite already used");
  } catch (error) {
    // Someone else used the link first, or the membership could not be made: leave no half-made account behind.
    await ctx.internalAdapter.deleteUser(user.id).catch(() => undefined);
    log("warn", "invite not accepted", { error: error instanceof Error ? error.message : String(error) });
    return invalid;
  }
  return { ok: true, kind: "invite" };
}
