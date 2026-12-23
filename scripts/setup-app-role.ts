import "dotenv/config";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { Pool } from "pg";
import { withStrictSsl } from "../lib/db/client";
import { loadEnv } from "../lib/env";

// Gives app_user (created by the security migration) a password and the login right, then saves the
// application's connection string as APP_DATABASE_URL in .env. The password is never printed.
//
//   npm run db:setup-app-role             first time: makes a random password and writes .env
//   npm run db:setup-app-role -- --rotate  new password, replaces APP_DATABASE_URL
//
// In CI, set APP_DB_PASSWORD and the script only sets the password (the workflow builds the URL itself).

const rotate = process.argv.includes("--rotate");

async function main() {
  const env = loadEnv();
  const fixed = process.env.APP_DB_PASSWORD;
  if (env.APP_DATABASE_URL && !rotate && !fixed) {
    console.log("APP_DATABASE_URL is already set. Use --rotate to replace the password.");
    return;
  }

  const password = fixed ?? randomBytes(24).toString("base64url");
  const pool = new Pool({ connectionString: withStrictSsl(env.DATABASE_URL_DIRECT), max: 1 });
  try {
    // ALTER ROLE cannot take a bind parameter, so the literal is escaped by the driver.
    const literal = (await pool.query("select quote_literal($1) as v", [password])).rows[0].v as string;
    await pool.query(`ALTER ROLE app_user WITH LOGIN PASSWORD ${literal}`);
  } finally {
    await pool.end();
  }

  if (fixed) {
    console.log("app_user password set from APP_DB_PASSWORD.");
    return;
  }

  // Same host as the pooled owner string (fall back to the direct one), different user.
  const base = new URL(env.DATABASE_URL_POOLED ?? env.DATABASE_URL_DIRECT);
  base.username = "app_user";
  base.password = password;
  const line = `APP_DATABASE_URL="${base.toString()}"`;

  const path = ".env";
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (/^APP_DATABASE_URL=.*$/m.test(text)) writeFileSync(path, text.replace(/^APP_DATABASE_URL=.*$/m, () => line));
  else appendFileSync(path, `${text.endsWith("\n") || text === "" ? "" : "\n"}${line}\n`);
  console.log("app_user can log in now. APP_DATABASE_URL was saved to .env (password not shown).");
}

main().catch((error) => {
  console.error(String(error).replace(/postgres(ql)?:\/\/\S+/g, "<url>"));
  process.exit(1);
});
