import { createHash, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { tenants, tenantSettings } from "@/lib/db/schema";
import { withTenant, type Db } from "@/lib/db/tenant";
import { log } from "@/lib/log";
import { hit } from "@/lib/ratelimit";
import { cleanText, type FieldMapping } from "./fields";
import { normalizePhone } from "./phone";
import { ingestEvent, type IntakeSource } from "./pipeline";

/**
 * The public QR / link form: a customer types their own name and WhatsApp number. Because it lets anyone type any
 * number, it is the one input that could be abused to message strangers, so it has several layers:
 *   honeypot field, consent tick-box, Turnstile, a limit per visitor and per business, a limit per number across all
 *   businesses, and a cooldown per number per business. Every submission becomes a request the owner can see.
 * Whatever happens after the checks, the visitor sees the same "thank you", so the form never reveals whether a
 * number was messaged recently or is on a STOP list.
 */

export interface FormInput {
  name: string;
  phone: string;
  /** The honeypot: a field people never see, so only bots fill it. */
  website?: string;
  consent: boolean;
  captchaToken?: string;
}

export type FormOutcome =
  | { ok: true }
  | { ok: false; status: 400 | 404 | 429 | 503; message: string; field?: "name" | "phone" | "consent"; retryAfter?: number };

export interface FormDeps {
  /** A hash of the visitor's address, from clientKey(). */
  visitor: string;
  captcha: "on" | "off" | "unavailable";
  verifyCaptcha: (token: string | undefined) => Promise<boolean>;
  /** Length of the per-visitor window in seconds (default 10 minutes). Only tests change it. */
  visitorWindowSeconds?: number;
}

export interface FormSource {
  sourceId: string;
  tenantId: string;
  name: string;
  businessName: string;
  defaultCountry: string;
}

/** Looks the form up by its public key. Null for an unknown, switched-off or paused one. */
export async function findFormSource(db: Db, key: string): Promise<FormSource | null> {
  const { rows } = await db.execute(sql`select * from resolve_source(${key})`);
  const row = rows[0] as { source_id: string; tenant_id: string; type: string; enabled: boolean; tenant_status: string; default_country: string } | undefined;
  if (!row || row.type !== "qr_form" || !row.enabled || row.tenant_status !== "active") return null;
  const [tenant] = await withTenant(db, row.tenant_id, (tx) => tx.select({ name: tenants.name }).from(tenants));
  return { sourceId: row.source_id, tenantId: row.tenant_id, name: "QR / link form", businessName: tenant?.name ?? "", defaultCountry: (row.default_country ?? "IN").toUpperCase() };
}

export async function submitPublicForm(db: Db, key: string, input: FormInput, deps: FormDeps): Promise<FormOutcome> {
  const form = await findFormSource(db, key);
  if (!form) return { ok: false, status: 404, message: "This form is not available." };

  // Bots fill every field. Pretend it worked, store nothing.
  if (input.website && input.website.trim() !== "") return { ok: true };

  const perVisitor = await hit(db, `form:visitor:${deps.visitor}`, 5, deps.visitorWindowSeconds ?? 10 * 60);
  if (!perVisitor.allowed) return { ok: false, status: 429, message: "Too many tries. Please wait a few minutes.", retryAfter: perVisitor.retryAfter };
  const perBusiness = await hit(db, `form:tenant:${form.tenantId}`, 60, 60 * 60);
  if (!perBusiness.allowed) return { ok: false, status: 429, message: "Too many submissions right now. Please try again later.", retryAfter: perBusiness.retryAfter };

  if (deps.captcha === "unavailable") return { ok: false, status: 503, message: "This form is not available right now." };
  if (deps.captcha === "on" && !(await deps.verifyCaptcha(input.captchaToken))) {
    return { ok: false, status: 400, message: "Please complete the check and try again." };
  }

  const name = cleanText(input.name ?? "", 80);
  if (!name) return { ok: false, status: 400, message: "Please enter your name.", field: "name" };

  const [settings] = await withTenant(db, form.tenantId, (tx) => tx.select().from(tenantSettings));
  const defaultCountry = form.defaultCountry;
  const phone = normalizePhone(input.phone, defaultCountry);
  if (!phone) return { ok: false, status: 400, message: "Please enter a WhatsApp number with its country code.", field: "phone" };
  if (!input.consent) return { ok: false, status: 400, message: "Please tick the box to agree.", field: "consent" };

  // One number can only be asked a few times a day across every business on the platform.
  const perPhone = await hit(db, `form:phone:${createHash("sha256").update(phone).digest("hex").slice(0, 24)}`, 3, 24 * 60 * 60);
  if (!perPhone.allowed) return { ok: true };

  const source: IntakeSource = {
    sourceId: form.sourceId,
    tenantId: form.tenantId,
    fieldMapping: {} as FieldMapping,
    triggerRule: { acceptAll: true },
    defaultCountry,
    cooldownHours: settings?.qrCooldownHours ?? 24,
  };
  const payload = {
    event: "qr_form",
    event_id: `qr:${randomUUID()}`,
    client_name: name,
    whatsapp_number: phone,
    // The customer ticked the box on the form: when, so there is a record of the consent.
    consent: { given: true, at: new Date().toISOString(), via: "qr_form" },
  };
  const result = await ingestEvent(db, source, payload, JSON.stringify(payload));
  log("info", "form submitted", { tenantId: form.tenantId, sourceId: form.sourceId, outcome: result.outcome });
  return { ok: true };
}
