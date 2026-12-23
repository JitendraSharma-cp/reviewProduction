import "dotenv/config";
import { createHash, randomBytes } from "node:crypto";
import { createPool } from "../lib/db/client";
import { loadEnv } from "../lib/env";

// Makes the one-time link that lets a super admin choose a password. Run as the table owner. There is no public sign-up
// and no password ever goes through a command line or a chat: open the link, set the password, then switch on
// two-step verification (required before the admin dashboard opens).
//
//   npm run admin:create -- --email you@example.com
//
// The link works once and expires in 24 hours. Run it again for a new one if it expires.

const args = process.argv.slice(2);
const email = args[args.indexOf("--email") + 1]?.trim().toLowerCase();

async function main() {
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Usage: npm run admin:create -- --email you@example.com");
  const env = loadEnv();
  const pool = createPool(env.DATABASE_URL_DIRECT, { max: 1 });
  try {
    if ((await pool.query("select 1 from users where email = $1", [email])).rowCount) throw new Error("That email already has an account. Use a reset link from the dashboard instead.");
    const token = randomBytes(32).toString("base64url");
    await pool.query(
      "insert into invites (kind, tenant_id, email, role, token_hash, expires_at, created_by) values ('invite', null, $1, 'super_admin', $2, now() + interval '24 hours', 'script')",
      [email, createHash("sha256").update(token).digest("hex")]
    );
    const base = (env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
    console.log(`Open this link within 24 hours to set the password for ${email} (shown once):\n${base}/accept/${token}`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(String(error).replace(/postgres(ql)?:\/\/\S+/g, "<url>"));
  process.exit(1);
});
