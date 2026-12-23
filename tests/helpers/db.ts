import "dotenv/config";
import { randomBytes } from "node:crypto";
import type { Pool } from "pg";
import { createPool } from "@/lib/db/client";
import { createAppDb, type Db } from "@/lib/db/tenant";

// Shared set-up for the database tests: an owner connection for seeding and clean-up, and the application connection
// (app_user) for the code under test. DB test files run one after another (see vitest.config.ts), because the job tick
// works on every tenant at once and must not meet another file's half-finished data.

export const ownerUrl = process.env.DATABASE_URL_DIRECT;
export const appUrl = process.env.APP_DATABASE_URL;
export const dbReady = Boolean(ownerUrl && appUrl);
if (!dbReady && process.env.REQUIRE_DB) throw new Error("REQUIRE_DB is set but DATABASE_URL_DIRECT / APP_DATABASE_URL are missing");

export interface TestDb {
  owner: Pool;
  appPool: Pool;
  db: Db;
  tenantIds: string[];
  close(): Promise<void>;
}

export function openTestDb(): TestDb {
  const owner = createPool(ownerUrl!, { max: 2 });
  const appPool = createPool(appUrl!, { max: 4 });
  const tenantIds: string[] = [];
  return {
    owner,
    appPool,
    db: createAppDb(appPool),
    tenantIds,
    async close() {
      if (tenantIds.length) await owner.query("delete from tenants where id = any($1)", [tenantIds]);
      await owner.end();
      await appPool.end();
    },
  };
}

export const stamp = `${Date.now()}-${randomBytes(3).toString("hex")}`;
export const newToken = () => randomBytes(18).toString("base64url");
export const randomPhone = () => `9198${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
