import "dotenv/config";
import { createPool } from "../lib/db/client";
import { loadEnv } from "../lib/env";

// Sets a tenant's review settings. Run as the table owner. The dashboard replaces this in phase 7.
//
//   npm run tenant:settings -- --tenant <id> [--place-id ChIJ...] [--owner-phone 9198...] [--delay-seconds 10]
//
// Only the options you give are changed.

const args = process.argv.slice(2);
const option = (name: string) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : undefined;
};

async function main() {
  const tenantId = option("tenant");
  if (!tenantId) throw new Error("Usage: --tenant <id> [--place-id ID] [--owner-phone DIGITS] [--delay-seconds N]");
  const placeId = option("place-id");
  const ownerPhone = option("owner-phone")?.replace(/\D/g, "");
  const delay = option("delay-seconds");
  if (placeId !== undefined && !/^[A-Za-z0-9_-]{10,200}$/.test(placeId)) throw new Error("--place-id does not look like a Google Place ID.");
  if (ownerPhone !== undefined && !/^\d{8,15}$/.test(ownerPhone)) throw new Error("--owner-phone must be 8 to 15 digits with the country code, for example 919811122233.");
  if (delay !== undefined && !(Number.isInteger(Number(delay)) && Number(delay) >= 10 && Number(delay) <= 7 * 24 * 3600)) throw new Error("--delay-seconds must be a whole number from 10 to 604800.");

  const pool = createPool(loadEnv().DATABASE_URL_DIRECT, { max: 1 });
  try {
    const result = await pool.query(
      `update tenant_settings set google_place_id = coalesce($2, google_place_id), owner_alert_phone = coalesce($3, owner_alert_phone),
         send_delay_seconds = coalesce($4::int, send_delay_seconds), updated_at = now() where tenant_id = $1`,
      [tenantId, placeId ?? null, ownerPhone ?? null, delay ?? null]
    );
    if (result.rowCount === 0) throw new Error("No such tenant.");
    console.log(`Settings updated for tenant ${tenantId}.`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(String(error).replace(/postgres(ql)?:\/\/\S+/g, "<url>"));
  process.exit(1);
});
