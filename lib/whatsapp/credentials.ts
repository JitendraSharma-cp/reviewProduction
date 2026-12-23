import { secretAccessLog, type tenantWhatsapp } from "@/lib/db/schema";
import type { TenantTx } from "@/lib/db/tenant";
import { decryptSecret } from "@/lib/crypto/secrets";
import { loadOnly } from "@/lib/env";

export interface Sender {
  phoneNumberId: string;
  token: string;
  template: string;
}

export type SenderResult = { ok: true; sender: Sender } | { ok: false; reason: string };

type WhatsappRow = typeof tenantWhatsapp.$inferSelect;

/**
 * Which number and which template a tenant sends with.
 *   shared    CreatPix's own number (from the environment), with the tenant's template or the default one
 *   own       the tenant's number; its token is decrypted here and the read is written to secret_access_log
 *   disabled  nothing is sent; requests wait as "held" until it is set up
 */
export type MessageKind = "client" | "alert";

export async function resolveSender(tx: TenantTx, tenantId: string, row: WhatsappRow | undefined, actor: string, kind: MessageKind = "client"): Promise<SenderResult> {
  const env = loadOnly(["WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_ACCESS_TOKEN", "WA_TEMPLATE_CLIENT_BUTTONS", "WA_TEMPLATE_OWNER_ALERT"]);
  if (!row || row.senderMode === "disabled") return { ok: false, reason: "WhatsApp is not set up for this business." };

  if (row.senderMode === "shared") {
    if (!env.WHATSAPP_PHONE_NUMBER_ID || !env.WHATSAPP_ACCESS_TOKEN) return { ok: false, reason: "The shared WhatsApp number is not configured on the platform." };
    const template = kind === "alert" ? (row.alertTemplate ?? env.WA_TEMPLATE_OWNER_ALERT) : (row.clientTemplate ?? env.WA_TEMPLATE_CLIENT_BUTTONS);
    if (!template) return { ok: false, reason: "No message template is set for this business." };
    return { ok: true, sender: { phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID, token: env.WHATSAPP_ACCESS_TOKEN, template } };
  }

  if (!row.phoneNumberId || !row.accessTokenEnc) return { ok: false, reason: "This business's WhatsApp number or token is missing." };
  const ownTemplate = kind === "alert" ? row.alertTemplate : row.clientTemplate;
  if (!ownTemplate) return { ok: false, reason: "No message template is set for this business." };
  let token: string;
  try {
    token = decryptSecret(row.accessTokenEnc, tenantId, "whatsapp_access_token");
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : "The WhatsApp token could not be read." };
  }
  await tx.insert(secretAccessLog).values({ tenantId, field: "whatsapp_access_token", actor });
  return { ok: true, sender: { phoneNumberId: row.phoneNumberId, token, template: ownTemplate } };
}
