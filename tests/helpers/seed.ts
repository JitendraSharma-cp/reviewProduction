import { randomBytes } from "node:crypto";
import { encryptSecret } from "@/lib/crypto/secrets";
import { SEND_JOB, sendJobKey } from "@/lib/jobs/names";
import { newToken, randomPhone, stamp, type TestDb } from "./db";

export interface SeedOptions {
  sending?: boolean;
  delay?: number;
  /** "none" leaves tenant_whatsapp empty. */
  mode?: "own" | "disabled" | "none";
  template?: string | null;
  /** The owner-alert template of the business (null: none). */
  alertTemplate?: string | null;
  status?: "active" | "paused";
  ownToken?: string;
  masterKey?: Buffer;
}

let counter = 0;

export async function seedTenant(t: TestDb, label: string, opts: SeedOptions = {}): Promise<string> {
  const { sending = true, delay = 0, mode = "own", template = "review_buttons", alertTemplate = "owner_alert_tpl", status = "active" } = opts;
  const tenantId = (await t.owner.query("insert into tenants (name, status) values ($1, $2) returning id", [`p5-test ${label} ${stamp}-${++counter}`, status])).rows[0].id as string;
  t.tenantIds.push(tenantId);
  await t.owner.query("insert into tenant_settings (tenant_id, sending_enabled, send_delay_seconds) values ($1, $2, $3::int * 60)", [tenantId, sending, delay]);
  if (mode !== "none") {
    const own = mode === "own";
    const enc = own ? encryptSecret(opts.ownToken ?? "tenant-own-token", tenantId, "whatsapp_access_token", opts.masterKey ?? (process.env.MASTER_KEY ? Buffer.from(process.env.MASTER_KEY, "base64") : randomBytes(32))) : null;
    await t.owner.query("insert into tenant_whatsapp (tenant_id, sender_mode, client_template, phone_number_id, access_token_enc, alert_template) values ($1, $2, $3, $4, $5, $6)", [
      tenantId,
      mode,
      template,
      own ? "5550001111" : null,
      enc,
      alertTemplate,
    ]);
  }
  return tenantId;
}

export interface SeededRequest {
  customerId: string;
  requestId: string;
  phone: string;
  token: string;
}

export async function seedRequest(
  t: TestDb,
  tenantId: string,
  opts: { name?: string; phone?: string; service?: string | null; status?: string; job?: boolean; runAt?: string } = {}
): Promise<SeededRequest> {
  const phone = opts.phone ?? randomPhone();
  const token = newToken();
  const customerId = (await t.owner.query("insert into customers (tenant_id, name, phone) values ($1, $2, $3) returning id", [tenantId, opts.name ?? "Asha Shah", phone])).rows[0].id as string;
  const requestId = (
    await t.owner.query(
      "insert into review_requests (tenant_id, customer_id, service_label, status, run_at, link_token) values ($1, $2, $3, $4, now() - interval '1 minute', $5) returning id",
      [tenantId, customerId, opts.service === undefined ? "Hair colour" : opts.service, opts.status ?? "scheduled", token]
    )
  ).rows[0].id as string;
  if (opts.job !== false) await seedJob(t, tenantId, requestId, opts.runAt);
  return { customerId, requestId, phone, token };
}

export async function seedJob(t: TestDb, tenantId: string, requestId: string, runAt = "now() - interval '1 minute'"): Promise<string> {
  return (
    await t.owner.query(`insert into jobs (tenant_id, key, type, payload, run_at) values ($1, $2, $3, $4, ${runAt}) returning id`, [tenantId, sendJobKey(requestId), SEND_JOB, { requestId }])
  ).rows[0].id as string;
}
