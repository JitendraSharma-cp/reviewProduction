import { sql } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth";
import { getAdminDb, getAppDb } from "@/lib/db/app";
import type { Db } from "@/lib/db/tenant";

/**
 * Who is looking at this page. Every dashboard page, server action and route handler calls one of the require functions
 * here, so access is checked in server code, not only hidden in the screen. The user and the business are read from the
 * database on every request: a disabled user or a paused business is locked out at once, with no waiting for a cookie to expire.
 */

export type Role = "super_admin" | "owner" | "staff";

export interface Viewer {
  userId: string;
  email: string;
  name: string;
  role: Role;
  tenantId: string | null;
  tenantName: string | null;
  twoFactorEnabled: boolean;
}

export async function getViewer(): Promise<Viewer | null> {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) return null;
  const found = await getAppDb().execute(sql`select * from memberships_for_user(${session.user.id})`);
  const row = found.rows[0] as { tenant_id: string | null; role: Role; active: boolean; tenant_name: string | null; tenant_status: string | null } | undefined;
  if (!row || !row.active) return null;
  if (row.role !== "super_admin" && row.tenant_status !== "active") return null;
  return {
    userId: session.user.id,
    email: session.user.email,
    name: session.user.name,
    role: row.role,
    tenantId: row.tenant_id,
    tenantName: row.tenant_name,
    twoFactorEnabled: Boolean((session.user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled),
  };
}

/** A signed-in user with a membership, for pages every role can see (their account page). */
export async function requireViewer(): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  return viewer;
}

export interface AdminContext extends Viewer {
  /** The super admin database role. Never hand this to code that serves a tenant. */
  db: Db;
}

/** Super admins only, with two-step verification switched on. */
export async function requireAdmin(): Promise<AdminContext> {
  const viewer = await requireViewer();
  if (viewer.role !== "super_admin") redirect("/app");
  if (!viewer.twoFactorEnabled) redirect("/account?setup2fa=1");
  return { ...viewer, db: getAdminDb() };
}

export interface OwnerContext extends Viewer {
  tenantId: string;
  tenantName: string;
  db: Db;
}

/** A business's own people. Owners can change things; staff can add customers and look. */
export async function requireTenantUser(options: { owner?: boolean } = {}): Promise<OwnerContext> {
  const viewer = await requireViewer();
  if (viewer.role === "super_admin" || !viewer.tenantId) redirect("/admin");
  if (options.owner && viewer.role !== "owner") redirect("/app");
  return { ...viewer, tenantId: viewer.tenantId, tenantName: viewer.tenantName ?? "Your business", db: getAppDb() };
}
