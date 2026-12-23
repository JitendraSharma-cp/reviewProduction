import "dotenv/config";
import { createPool } from "../lib/db/client";
import { loadEnv } from "../lib/env";

// Read-only: connects and reports who we are. Prints no secrets.
async function main() {
  const env = loadEnv();
  const targets = [
    ["direct", env.DATABASE_URL_DIRECT],
    ["pooled", env.DATABASE_URL_POOLED],
    ["app", env.APP_DATABASE_URL],
  ] as const;
  for (const [name, url] of targets) {
    if (!url) {
      console.log(`${name}: not set`);
      continue;
    }
    const pool = createPool(url, { max: 1 });
    try {
      const { rows } = await pool.query(
        "select current_user as role, current_database() as db, (select rolbypassrls from pg_roles where rolname = current_user) as bypass_rls"
      );
      console.log(`${name}: ok, role ${rows[0].role}, database ${rows[0].db}, bypasses row-level security: ${rows[0].bypass_rls}`);
    } catch (error) {
      console.log(`${name}: FAILED, ${(error as Error).message.replace(/postgres(ql)?:\/\/\S+/g, "<url>")}`);
      process.exitCode = 1;
    } finally {
      await pool.end();
    }
  }
}

void main();
