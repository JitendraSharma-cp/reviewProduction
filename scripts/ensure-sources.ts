import "dotenv/config";
import { createPool } from "../lib/db/client";
import { ensureDefaultSources } from "../lib/intake/sources";
import { loadEnv } from "../lib/env";

// Gives a tenant the sources every business gets (webhook, quick add, file import, and a Google Sheet source that starts switched off).
// Safe to run again: it only creates what is missing.
//
//   npm run tenants:ensure-sources                 every tenant
//   npm run tenants:ensure-sources -- --tenant <id>   one tenant

const args = process.argv.slice(2);
const only = args.includes("--tenant") ? args[args.indexOf("--tenant") + 1] : undefined;

async function main() {
  const pool = createPool(loadEnv().DATABASE_URL_DIRECT, { max: 1 });
  try {
    const { rows } = await pool.query<{ id: string; name: string }>(only ? "select id, name from tenants where id = $1" : "select id, name from tenants order by created_at", only ? [only] : []);
    if (rows.length === 0) console.log("No tenants found.");
    for (const tenant of rows) {
      const result = await ensureDefaultSources(pool, tenant.id);
      console.log(`${tenant.name}: ${result.created.length ? `created ${result.created.join(", ")}` : "already complete"}`);
      // A tenant that had no webhook gets a new one. Its secret exists only now, so show it once.
      if (result.webhookSecret) console.log(`  new webhook key ${result.webhookKey}, secret (shown once): ${result.webhookSecret}`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(String(error).replace(/postgres(ql)?:\/\/\S+/g, "<url>"));
  process.exit(1);
});
