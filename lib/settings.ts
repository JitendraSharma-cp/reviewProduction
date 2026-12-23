import { eq } from "drizzle-orm";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { tenantSettings, tenantWhatsapp } from "@/lib/db/schema";
import { withTenant, type Db } from "@/lib/db/tenant";
import { normalizePhone } from "@/lib/intake/phone";
import { releaseHeldRequests } from "@/lib/requests";

/**
 * A business's review settings, shared by the owner's Settings page and the super admin's tenant page. The owner gets
 * tighter limits. Both write an audit line, and neither can touch another business: the caller passes the tenant, and
 * the connection (the application role or the admin role) decides what it may do.
 */

export const OWNER_MAX_DELAY_MINUTES = 24 * 60;
export const ADMIN_MAX_DELAY_MINUTES = 7 * 24 * 60;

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
  delayMinutes: z.coerce.number().int().min(0),
  language: z.enum(["en", "hi", "gu"]).default("en"),
});

export type SettingsResult = { ok: true } | { ok: false; error: string };

export async function saveSettings(db: Db, tenantId: string, raw: unknown, actor: string, limits: { maxDelayMinutes: number }): Promise<SettingsResult> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Please check the delay: it must be a whole number of minutes." };
  const value = parsed.data;
  if (value.delayMinutes > limits.maxDelayMinutes) return { ok: false, error: `The delay can be at most ${limits.maxDelayMinutes} minutes.` };

  let placeId: string | null;
  try {
    placeId = parsePlaceId(value.placeId);
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
  let ownerPhone: string | null = null;
  if (value.ownerPhone.trim()) {
    ownerPhone = normalizePhone(value.ownerPhone, "IN");
    if (!ownerPhone) return { ok: false, error: "The owner's WhatsApp number is not valid. Include the country code, for example 919811122233." };
  }

  await withTenant(db, tenantId, async (tx) => {
    await tx
      .update(tenantSettings)
      .set({ googlePlaceId: placeId, ownerAlertPhone: ownerPhone, sendDelayMinutes: value.delayMinutes, language: value.language, updatedAt: new Date() })
      .where(eq(tenantSettings.tenantId, tenantId));
    await audit(tx, tenantId, actor, "settings.updated", "tenant_settings", tenantId, { placeIdSet: Boolean(placeId), ownerPhoneSet: Boolean(ownerPhone), delayMinutes: value.delayMinutes, language: value.language });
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
    const [settings] = await tx.select({ placeId: tenantSettings.googlePlaceId, delay: tenantSettings.sendDelayMinutes }).from(tenantSettings);
    const [whatsapp] = await tx.select({ mode: tenantWhatsapp.senderMode }).from(tenantWhatsapp);
    return { placeId: settings?.placeId ?? null, delay: settings?.delay ?? 120, mode: whatsapp?.mode ?? "disabled" };
  });
  if (on && !state.placeId) return { ok: false, error: "Set the Google Place ID first, so the review button has somewhere to go." };

  await withTenant(db, tenantId, async (tx) => {
    await tx.update(tenantSettings).set({ sendingEnabled: on, updatedAt: new Date() }).where(eq(tenantSettings.tenantId, tenantId));
    await audit(tx, tenantId, actor, on ? "sending.on" : "sending.off", "tenant_settings", tenantId);
  });
  const released = on ? await releaseHeldRequests(db, tenantId, state.delay, actor) : 0;
  return { ok: true, released };
}
