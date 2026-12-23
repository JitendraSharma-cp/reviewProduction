import "dotenv/config";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createPool } from "../lib/db/client";
import { ensureDefaultSources } from "../lib/intake/sources";
import { loadEnv } from "../lib/env";

// Creates a tenant with its default sources (webhook, quick add, file import, QR form), as the table owner (creating tenants is not something the
// application role may do).
//
//   npm run tenant:create -- --name "CreatPix PMS"                 prints the URL and the secret once
//   npm run tenant:create -- --name "CreatPix PMS" --save-dev      saves them to .env for the fake sender
//
// Sending stays OFF for the new tenant: its events are stored and held until sending is turned on.

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : undefined;
};

function saveToEnv(values: Record<string, string>) {
  const path = ".env";
  let text = existsSync(path) ? readFileSync(path, "utf8") : "";
  for (const [key, value] of Object.entries(values)) {
    const line = `${key}="${value}"`;
    text = new RegExp(`^${key}=.*$`, "m").test(text) ? text.replace(new RegExp(`^${key}=.*$`, "m"), () => line) : `${text}${text && !text.endsWith("\n") ? "\n" : ""}${line}\n`;
  }
  writeFileSync(path, text);
}

async function main() {
  const name = option("name");
  if (!name) throw new Error('Give the tenant a name: --name "CreatPix PMS"');
  const pool = createPool(loadEnv().DATABASE_URL_DIRECT, { max: 1 });
  let publicKey = "";
  let secret = "";
  try {
    const client = await pool.connect();
    try {
      await client.query("begin");
      const tenant = (await client.query("insert into tenants (name) values ($1) returning id", [name])).rows[0].id as string;
      await client.query("insert into tenant_settings (tenant_id) values ($1)", [tenant]);
      await client.query("commit");
      // The webhook, quick add, file import and QR form sources every business gets.
      const sources = await ensureDefaultSources(pool, tenant);
      publicKey = sources.webhookKey ?? "";
      secret = sources.webhookSecret ?? "";
      console.log(`Tenant "${name}" created (${tenant}). Sending is OFF: events are held until you turn it on.`);
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }

  const base = (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
  console.log(`Webhook URL: ${base}/api/w/${publicKey}`);
  if (flag("save-dev")) {
    saveToEnv({ DEV_WEBHOOK_KEY: publicKey, DEV_WEBHOOK_SECRET: secret });
    console.log("The key and secret were saved to .env for `npm run fake-pms` (secret not shown).");
  } else {
    console.log(`Secret (shown once, send it privately): ${secret}`);
  }
}

main().catch((error) => {
  console.error(String(error).replace(/postgres(ql)?:\/\/\S+/g, "<url>"));
  process.exit(1);
});
