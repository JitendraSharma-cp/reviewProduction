import "dotenv/config";
import { createPool } from "../lib/db/client";
import { createAppDb } from "../lib/db/tenant";
import { loadEnv } from "../lib/env";
import { releaseHeldRequests } from "../lib/requests";

// Turns sending on or off for a tenant. Turning it on can also release what was held back while it was off.
//
//   npm run tenant:sending -- --tenant <id> --on [--release]
//   npm run tenant:sending -- --tenant <id> --off
//
// Until there is a dashboard, this is how a business starts sending. Run as the table owner; --release uses app_user.

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const tenantId = args.includes("--tenant") ? args[args.indexOf("--tenant") + 1] : undefined;

async function main() {
  if (!tenantId || flag("on") === flag("off")) throw new Error("Usage: --tenant <id> --on [--release]   or   --tenant <id> --off");
  const env = loadEnv();
  const owner = createPool(env.DATABASE_URL_DIRECT, { max: 1 });
  try {
    const { rows } = await owner.query("update tenant_settings set sending_enabled = $2, updated_at = now() where tenant_id = $1 returning send_delay_seconds", [tenantId, flag("on")]);
    if (rows.length === 0) throw new Error("No such tenant.");
    console.log(`Sending is now ${flag("on") ? "ON" : "OFF"} for ${tenantId}.`);
    if (flag("on") && flag("release")) {
      if (!env.APP_DATABASE_URL) throw new Error("APP_DATABASE_URL is needed to release held requests.");
      const app = createPool(env.APP_DATABASE_URL, { max: 1 });
      try {
        const count = await releaseHeldRequests(createAppDb(app), tenantId, rows[0].send_delay_seconds, "script:set-sending");
        console.log(`${count} held request(s) released. Each goes out after the usual ${rows[0].send_delay_seconds}-second delay.`);
      } finally {
        await app.end();
      }
    }
  } finally {
    await owner.end();
  }
}

main().catch((error) => {
  console.error(String(error).replace(/postgres(ql)?:\/\/\S+/g, "<url>"));
  process.exit(1);
});
