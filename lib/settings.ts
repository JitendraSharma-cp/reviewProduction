import { eq } from "drizzle-orm";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { tenantSettings, tenantWhatsapp } from "@/lib/db/schema";
import { withTenant, type Db } from "@/lib/db/tenant";
import { countryOrDefault } from "@/lib/intake/countries";
import { normalizePhone } from "@/lib/intake/phone";
import { releaseHeldRequests } from "@/lib/requests";

/**
 * A business's review settings, shared by the owner's Settings page and the super admin's tenant page. The owner gets
 * tighter limits. Both write an audit line, and neither can touch another business: the caller passes the tenant, and
 * the connection (the application role or the admin role) decides what it may do.
 */

/** The wait before a review request goes out, in seconds. Never under 10 (a customer needs a moment after paying). */
export const MIN_DELAY_SECONDS = 10;
export const DEFAULT_DELAY_SECONDS = 10;
export const OWNER_MAX_DELAY_SECONDS = 24 * 60 * 60;
export const ADMIN_MAX_DELAY_SECONDS = 7 * 24 * 60 * 60;

/** Adds up the hours, minutes and seconds boxes of the delay input. A blank box counts as 0; anything else that is not a whole number gives NaN, which the validation rejects. */
export function delaySecondsOf(form: FormData): number {
  const part = (name: string) => {
    const raw = String(form.get(name) ?? "").trim();
    return raw === "" ? 0 : Number(raw);
  };
  return part("delayHours") * 3600 + part("delayMinutes") * 60 + part("delaySeconds");
}

/** "2 hours 5 minutes 10 seconds" for a number of seconds, for messages and hints. */
export function describeDelay(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const sec = seconds % 60;
  const parts = [h && `${h} hour${h === 1 ? "" : "s"}`, m && `${m} minute${m === 1 ? "" : "s"}`, sec && `${sec} second${sec === 1 ? "" : "s"}`].filter(Boolean);
  return parts.length ? parts.join(" ") : "0 seconds";
}

const PLACE_ID = /^[A-Za-z0-9_-]{10,200}$/;

/** Accepts a bare Place ID or a pasted Google review link that contains one. */
export function parsePlaceId(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  if (PLACE_ID.test(text)) return text;
  try {
    const found = new URL(text).searchParams.get("placeid");
    if (found && PLACE_ID.test(found)) return found;
  } catch {
    // not a URL
  }
  throw new Error("That does not look like a Google Place ID. It starts with ChIJ and has no spaces.");
}

const input = z.object({
  placeId: z.string().max(400).default(""),
  ownerPhone: z.string().max(30).default(""),
  defaultCountry: z.string().max(4).default("IN"),
  delaySeconds: z.coerce.number().int(),
});

export type SettingsResult = { ok: true } | { ok: false; error: string };

export async function saveSettings(db: Db, tenantId: string, raw: unknown, actor: string, limits: { maxDelaySeconds: number }): Promise<SettingsResult> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Please check the delay: hours, minutes and seconds must be whole numbers." };
  const value = parsed.data;
  if (value.delaySeconds < MIN_DELAY_SECONDS) return { ok: false, error: `The wait must be at least ${MIN_DELAY_SECONDS} seconds.` };
  if (value.delaySeconds > limits.maxDelaySeconds) return { ok: false, error: `The wait can be at most ${describeDelay(limits.maxDelaySeconds)}.` };

  let placeId: string | null;
  try {
    placeId = parsePlaceId(value.placeId);
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
  const defaultCountry = countryOrDefault(value.defaultCountry);
  let ownerPhone: string | null = null;
  if (value.ownerPhone.trim()) {
    ownerPhone = normalizePhone(value.ownerPhone, defaultCountry);
    if (!ownerPhone) return { ok: false, error: "The owner's WhatsApp number is not valid. Check the country and the number." };
  }

  await withTenant(db, tenantId, async (tx) => {
    await tx
      .update(tenantSettings)
      .set({ googlePlaceId: placeId, ownerAlertPhone: ownerPhone, defaultCountry, sendDelaySeconds: value.delaySeconds, updatedAt: new Date() })
      .where(eq(tenantSettings.tenantId, tenantId));
    await audit(tx, tenantId, actor, "settings.updated", "tenant_settings", tenantId, { placeIdSet: Boolean(placeId), ownerPhoneSet: Boolean(ownerPhone), defaultCountry, delaySeconds: value.delaySeconds });
  });
  return { ok: true };
}

export type SendingResult = { ok: true; released: number } | { ok: false; error: string };

/**
 * Turns sending on or off. Turning it on needs a Place ID (the review button would lead nowhere without it) and releases
 * the requests held while it was off, each after the usual delay counted from now.
 */
export async function setSending(db: Db, tenantId: string, on: boolean, actor: string): Promise<SendingResult> {
  const state = await withTenant(db, tenantId, async (tx) => {
    const [settings] = await tx.select({ placeId: tenantSettings.googlePlaceId, delay: tenantSettings.sendDelaySeconds }).from(tenantSettings).where(eq(tenantSettings.tenantId, tenantId));
    const [whatsapp] = await tx.select({ mode: tenantWhatsapp.senderMode }).from(tenantWhatsapp).where(eq(tenantWhatsapp.tenantId, tenantId));
    return { placeId: settings?.placeId ?? null, delay: settings?.delay ?? DEFAULT_DELAY_SECONDS, mode: whatsapp?.mode ?? "disabled" };
  });
  if (on && !state.placeId) return { ok: false, error: "Set the Google Place ID first, so the review button has somewhere to go." };

  await withTenant(db, tenantId, async (tx) => {
    await tx.update(tenantSettings).set({ sendingEnabled: on, updatedAt: new Date() }).where(eq(tenantSettings.tenantId, tenantId));
    await audit(tx, tenantId, actor, on ? "sending.on" : "sending.off", "tenant_settings", tenantId);
  });
  const released = on ? await releaseHeldRequests(db, tenantId, state.delay, actor) : 0;
  return { ok: true, released };
}
