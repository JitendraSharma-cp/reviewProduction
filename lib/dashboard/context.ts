import { and, eq } from "drizzle-orm";
import { tenantSettings, tenantSources, tenantWhatsapp } from "@/lib/db/schema";
import { withTenant, type Db } from "@/lib/db/tenant";

/** What a business has and has not set up yet, for the owner's home screen. */
export interface Setup {
  placeIdSet: boolean;
  ownerPhoneSet: boolean;
  senderReady: boolean;
  sendingOn: boolean;
  delayMinutes: number;
  placeId: string | null;
  ownerPhone: string | null;
}

export async function loadSetup(db: Db, tenantId: string): Promise<Setup> {
  return withTenant(db, tenantId, async (tx) => {
    const [settings] = await tx.select().from(tenantSettings);
    const [whatsapp] = await tx.select({ mode: tenantWhatsapp.senderMode, template: tenantWhatsapp.clientTemplate }).from(tenantWhatsapp);
    return {
      placeIdSet: Boolean(settings?.googlePlaceId),
      ownerPhoneSet: Boolean(settings?.ownerAlertPhone),
      senderReady: Boolean(whatsapp && whatsapp.mode !== "disabled"),
      sendingOn: Boolean(settings?.sendingEnabled),
      delayMinutes: settings?.sendDelayMinutes ?? 120,
      placeId: settings?.googlePlaceId ?? null,
      ownerPhone: settings?.ownerAlertPhone ?? null,
    };
  });
}

/** The public key of the business's QR / link form, to build its address. */
export async function formKey(db: Db, tenantId: string): Promise<string | null> {
  return withTenant(db, tenantId, async (tx) => {
    const [row] = await tx
      .select({ key: tenantSources.publicKey })
      .from(tenantSources)
      .where(and(eq(tenantSources.tenantId, tenantId), eq(tenantSources.type, "qr_form"), eq(tenantSources.enabled, true)))
      .limit(1);
    return row?.key ?? null;
  });
}

/** The ways a business can bring customers in that the super admin can switch off. */
export type Feature = "quick_add" | "csv" | "qr_form" | "sheet";
export type FeatureAccess = Record<Feature, boolean>;

/**
 * Which of those a business may use. A feature is open when its source is enabled. The Google Sheet source is only made when
 * the owner connects one, so "no sheet source yet" is open (they can connect); it is locked only when one exists and is off.
 */
export async function featureAccess(db: Db, tenantId: string): Promise<FeatureAccess> {
  const rows = await withTenant(db, tenantId, (tx) => tx.select({ type: tenantSources.type, enabled: tenantSources.enabled }).from(tenantSources).where(eq(tenantSources.tenantId, tenantId)));
  const on = (type: string) => rows.some((r) => r.type === type && r.enabled);
  const has = (type: string) => rows.some((r) => r.type === type);
  return { quick_add: on("quick_add"), csv: on("csv"), qr_form: on("qr_form"), sheet: !has("sheet") || on("sheet") };
}

export const baseUrl = () => (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
