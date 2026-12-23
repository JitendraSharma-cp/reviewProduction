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
  language: string;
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
      language: settings?.language ?? "en",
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
      .where(and(eq(tenantSources.type, "qr_form"), eq(tenantSources.enabled, true)))
      .limit(1);
    return row?.key ?? null;
  });
}

export const baseUrl = () => (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
