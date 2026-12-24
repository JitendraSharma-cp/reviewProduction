import { secretAccessLog, type tenantWhatsapp } from "@/lib/db/schema";
import type { TenantTx } from "@/lib/db/tenant";
import { decryptSecret } from "@/lib/crypto/secrets";

export interface Sender {
  phoneNumberId: string;
  token: string;
  template: string;
}

export type SenderResult = { ok: true; sender: Sender } | { ok: false; reason: string };

type WhatsappRow = typeof tenantWhatsapp.$inferSelect;

/**
 * Which number and which template a tenant sends with. Every business sends from its own WhatsApp number: its token is
 * decrypted here and the read is written to secret_access_log. Anything else ("disabled", or a leftover "shared" row from
 * before that mode was removed) sends nothing, and requests wait as "held" until the business is set up.
 */
export type MessageKind = "client" | "alert";

export async function resolveSender(tx: TenantTx, tenantId: string, row: WhatsappRow | undefined, actor: string, kind: MessageKind = "client"): Promise<SenderResult> {
  if (!row || row.senderMode !== "own") return { ok: false, reason: "WhatsApp is not set up for this business." };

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
