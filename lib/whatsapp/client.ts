import { loadOnly } from "@/lib/env";

/**
 * Sends a template message through Meta's WhatsApp Cloud API.
 *
 * The result says what we KNOW, because a message must never be sent twice and Meta offers no idempotency key:
 *   sent      Meta accepted it and gave us its message id.
 *   rejected  Meta refused it, or it never left our side. Nothing was sent. `retryable` says whether trying again can help.
 *   unknown   The request went out but we did not get a clear answer (a timeout, a dropped connection). It may or may not
 *             have been sent, so the caller must NOT send it again by itself.
 */
export type SendResult =
  | { kind: "sent"; messageId: string }
  | { kind: "rejected"; code?: number; message: string; retryable: boolean }
  | { kind: "unknown"; message: string };

export interface TemplateMessage {
  phoneNumberId: string;
  token: string;
  /** Digits with the country code. */
  to: string;
  template: string;
  /** Values for {{1}}, {{2}}... in the body. */
  bodyParams: string[];
  /** One value per URL button, in button order. Meta appends it to that button's base URL. */
  buttonParams: string[];
}

export interface WhatsAppClient {
  sendTemplate(message: TemplateMessage): Promise<SendResult>;
}

// Errors where waiting and trying again can work: throttling and Meta-side hiccups. Everything else (bad number, template
// problem, expired token, blocked) will fail the same way next time. From Meta's error-code reference; UNVERIFIED against
// today's docs, so an unlisted code is treated as final and shown to the owner, which is the safer mistake.
const RETRYABLE_CODES = new Set([2, 4, 17, 32, 613, 1, 130429, 131000, 131016, 131056, 80007]);
// Template-not-found for this language: the same template may exist under another language code.
const LANGUAGE_MISSING = 132001;
const LANGUAGES = ["en_US", "en", "en_GB"];
// The request never reached Meta, so nothing was sent.
const NOT_SENT = new Set(["ENOTFOUND", "ECONNREFUSED", "EAI_AGAIN"]);

/** Template parameters may not contain newlines or tabs, and may not be empty. */
export function templateParam(value: string, max = 200): string {
  const text = value.replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim();
  if (!text) return "-";
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

export function createMetaClient(options: { version?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {}): WhatsAppClient {
  const version = options.version ?? loadOnly(["WHATSAPP_API_VERSION"]).WHATSAPP_API_VERSION;
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8000;

  async function post(message: TemplateMessage, language: string): Promise<SendResult> {
    const url = `https://graph.facebook.com/${version}/${message.phoneNumberId}/messages`;
    const body = {
      messaging_product: "whatsapp",
      to: message.to,
      type: "template",
      template: {
        name: message.template,
        language: { code: language },
        components: [
          { type: "body", parameters: message.bodyParams.map((text) => ({ type: "text", text: templateParam(text, 400) })) },
          ...message.buttonParams.map((value, index) => ({
            type: "button",
            sub_type: "url",
            index: String(index),
            parameters: [{ type: "text", text: templateParam(value, 100) }],
          })),
        ],
      },
    };

    let response: Response;
    try {
      response = await doFetch(url, {
        method: "POST",
        headers: { authorization: `Bearer ${message.token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
    } catch (error) {
      const cause = (error as { cause?: { code?: string } } | undefined)?.cause?.code;
      if (cause && NOT_SENT.has(cause)) return { kind: "rejected", message: "Could not reach WhatsApp.", retryable: true };
      // A timeout or a dropped connection: the request may have been delivered.
      return { kind: "unknown", message: error instanceof Error && error.name === "TimeoutError" ? "WhatsApp did not answer in time." : "The connection to WhatsApp failed." };
    }

    let json: { messages?: Array<{ id?: string }>; error?: { code?: number; message?: string; type?: string } } | undefined;
    try {
      json = await response.json();
    } catch {
      json = undefined;
    }

    if (response.ok) {
      const id = json?.messages?.[0]?.id;
      return id ? { kind: "sent", messageId: id } : { kind: "unknown", message: "WhatsApp accepted the request but returned no message id." };
    }

    const code = json?.error?.code;
    // Meta's own words can contain the recipient's number, so only the code and the kind of error are kept.
    const reason = code ? `WhatsApp refused the message (error ${code}${json?.error?.type ? `, ${json.error.type}` : ""}).` : `WhatsApp refused the message (HTTP ${response.status}).`;
    const retryable = response.status === 429 || response.status >= 500 || (code !== undefined && RETRYABLE_CODES.has(code));
    return { kind: "rejected", code, message: reason, retryable };
  }

  return {
    async sendTemplate(message) {
      let last: SendResult = { kind: "rejected", message: "No template language was tried.", retryable: false };
      for (const language of LANGUAGES) {
        last = await post(message, language);
        if (!(last.kind === "rejected" && last.code === LANGUAGE_MISSING)) return last;
      }
      return { kind: "rejected", code: LANGUAGE_MISSING, message: "Template not found in en_US, en or en_GB. Check its name and that it is approved on this WhatsApp account.", retryable: false };
    },
  };
}
