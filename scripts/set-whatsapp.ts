import "dotenv/config";
import { createPool } from "../lib/db/client";
import { encryptSecret, CURRENT_KEY_VERSION } from "../lib/crypto/secrets";
import { loadEnv } from "../lib/env";

// Sets how a tenant sends WhatsApp messages. Run as the table owner.
//
//   TENANT_WA_TOKEN=... npm run tenant:whatsapp -- --tenant <id> --mode own --phone-number-id 123 --template NAME
//       [--alert-template NAME] [--reply-template NAME] [--resolved-template NAME]
//       The tenant's own number. The token is read from the TENANT_WA_TOKEN environment variable, never from an argument
//       (arguments end up in shell history), encrypted, and never shown again.
//
//   npm run tenant:whatsapp -- --tenant <id> --mode disabled

const args = process.argv.slice(2);
const option = (name: string) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : undefined;
};

async function main() {
  const tenantId = option("tenant");
  const mode = option("mode");
  if (!tenantId || !["own", "disabled"].includes(mode ?? "")) throw new Error("Usage: --tenant <id> --mode own|disabled [--template NAME] [--phone-number-id N]");
  const template = option("template") ?? null;
  const alertTemplate = option("alert-template") ?? null;
  const replyTemplate = option("reply-template") ?? null;
  const resolvedTemplate = option("resolved-template") ?? null;
  const phoneNumberId = option("phone-number-id") ?? null;
  if (phoneNumberId && !/^\d+$/.test(phoneNumberId)) throw new Error("--phone-number-id must be numeric");

  let tokenEnc: string | null = null;
  if (mode === "own") {
    const token = process.env.TENANT_WA_TOKEN;
    if (!phoneNumberId || !token) throw new Error("Mode own needs --phone-number-id and the token in the TENANT_WA_TOKEN environment variable.");
    tokenEnc = encryptSecret(token, tenantId, "whatsapp_access_token");
  }

  const pool = createPool(loadEnv().DATABASE_URL_DIRECT, { max: 1 });
  try {
    const exists = await pool.query("select 1 from tenants where id = $1", [tenantId]);
    if (exists.rowCount === 0) throw new Error("No such tenant.");
    await pool.query(
      `insert into tenant_whatsapp (tenant_id, sender_mode, client_template, phone_number_id, access_token_enc, key_version, alert_template, reply_template, resolved_template)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       on conflict (tenant_id) do update set sender_mode = excluded.sender_mode, client_template = excluded.client_template,
         phone_number_id = excluded.phone_number_id, access_token_enc = excluded.access_token_enc, key_version = excluded.key_version, alert_template = coalesce(excluded.alert_template, tenant_whatsapp.alert_template),
         reply_template = coalesce(excluded.reply_template, tenant_whatsapp.reply_template), resolved_template = coalesce(excluded.resolved_template, tenant_whatsapp.resolved_template), updated_at = now()`,
      [tenantId, mode, template, mode === "own" ? phoneNumberId : null, tokenEnc, CURRENT_KEY_VERSION, alertTemplate, replyTemplate, resolvedTemplate]
    );
    console.log(`WhatsApp for tenant ${tenantId}: mode ${mode}${template ? `, template ${template}` : ""}${tokenEnc ? ", token stored encrypted" : ""}.`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(String(error).replace(/postgres(ql)?:\/\/\S+/g, "<url>"));
  process.exit(1);
});
