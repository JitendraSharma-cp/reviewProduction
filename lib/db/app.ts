import { createPool } from "./client";
import { createAppDb, type Db } from "./tenant";
import { loadOnly } from "../env";

import type { Pool } from "pg";

let cached: Db | undefined;
let pool: Pool | undefined;
let adminCached: Db | undefined;
let adminPool: Pool | undefined;

/** The application's database: connects as app_user, never as the table owner. Created on first use. */
export function getAppDb(): Db {
  return (cached ??= createAppDb(getAppPool()));
}

/** The pool behind getAppDb(), also used by the login library. */
export function getAppPool(): Pool {
  if (!pool) {
    // Only this one: the running app must not need the owner's connection string.
    const { APP_DATABASE_URL } = loadOnly(["APP_DATABASE_URL"]);
    if (!APP_DATABASE_URL) throw new Error("APP_DATABASE_URL is not set. Run `npm run db:setup-app-role`.");
    pool = createPool(APP_DATABASE_URL, { max: 5 });
  }
  return pool;
}

/**
 * The super admin database role. Only code that has first checked a super admin session may call this (see
 * lib/auth/session.ts, requireAdmin). It is a different login from the application role and is not reachable from the
 * public routes.
 */
export function getAdminDb(): Db {
  return (adminCached ??= createAppDb(getAdminPool()));
}

export function getAdminPool(): Pool {
  if (!adminPool) {
    const { ADMIN_DATABASE_URL } = loadOnly(["ADMIN_DATABASE_URL"]);
    if (!ADMIN_DATABASE_URL) throw new Error("ADMIN_DATABASE_URL is not set. Run `npm run db:setup-admin-role`.");
    adminPool = createPool(ADMIN_DATABASE_URL, { max: 3 });
  }
  return adminPool;
}
