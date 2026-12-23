import "dotenv/config";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { Pool } from "pg";
import { withStrictSsl } from "../lib/db/client";
import { loadEnv } from "../lib/env";

// Gives admin_user (created by the auth security migration) a password and the login right, then saves its connection
// string as ADMIN_DATABASE_URL in .env. This is the role of the super admin dashboard. The password is never printed.
//
//   npm run db:setup-admin-role             first time
//   npm run db:setup-admin-role -- --rotate  new password
//
// In CI, set ADMIN_DB_PASSWORD and the script only sets the password.

const rotate = process.argv.includes("--rotate");

async function main() {
  const env = loadEnv();
  const fixed = process.env.ADMIN_DB_PASSWORD;
  if (env.ADMIN_DATABASE_URL && !rotate && !fixed) {
    console.log("ADMIN_DATABASE_URL is already set. Use --rotate to replace the password.");
    return;
  }

  const password = fixed ?? randomBytes(24).toString("base64url");
  const pool = new Pool({ connectionString: withStrictSsl(env.DATABASE_URL_DIRECT), max: 1 });
  try {
    const literal = (await pool.query("select quote_literal($1) as v", [password])).rows[0].v as string;
    await pool.query(`ALTER ROLE admin_user WITH LOGIN PASSWORD ${literal}`);
  } finally {
    await pool.end();
  }

  if (fixed) {
    console.log("admin_user password set from ADMIN_DB_PASSWORD.");
    return;
  }

  const base = new URL(env.DATABASE_URL_POOLED ?? env.DATABASE_URL_DIRECT);
  base.username = "admin_user";
  base.password = password;
  const line = `ADMIN_DATABASE_URL="${base.toString()}"`;

  const path = ".env";
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (/^ADMIN_DATABASE_URL=.*$/m.test(text)) writeFileSync(path, text.replace(/^ADMIN_DATABASE_URL=.*$/m, () => line));
  else appendFileSync(path, `${text.endsWith("\n") || text === "" ? "" : "\n"}${line}\n`);
  console.log("admin_user can log in now. ADMIN_DATABASE_URL was saved to .env (password not shown).");
}

main().catch((error) => {
  console.error(String(error).replace(/postgres(ql)?:\/\/\S+/g, "<url>"));
  process.exit(1);
});
