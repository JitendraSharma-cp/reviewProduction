import { eq } from "drizzle-orm";
import { businessTypeOf, type AiQuickCache, type BusinessType, type FormConfig } from "@/lib/form";
import { tenants, tenantSettings, tenantSources, tenantWhatsapp } from "@/lib/db/schema";
import { withTenant, type Db } from "@/lib/db/tenant";

/** What a business has and has not set up yet, for the owner's home screen. */
export interface Setup {
  placeIdSet: boolean;
  ownerPhoneSet: boolean;
  senderReady: boolean;
  sendingOn: boolean;
  delaySeconds: number;
  placeId: string | null;
  ownerPhone: string | null;
  defaultCustomerName: string;
  defaultServiceLabel: string;
  /** Two-letter country assumed for a number typed or sent without a country code. */
  defaultCountry: string;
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
      delaySeconds: settings?.sendDelaySeconds ?? 10,
      placeId: settings?.googlePlaceId ?? null,
      ownerPhone: settings?.ownerAlertPhone ?? null,
      defaultCustomerName: settings?.defaultCustomerName ?? "there",
      defaultServiceLabel: settings?.defaultServiceLabel ?? "",
      defaultCountry: settings?.defaultCountry ?? "IN",
    };
  });
}

/** The ways a business can bring customers in that the super admin can switch off. */
export type Feature = "quick_add" | "csv" | "sheet";
export type FeatureAccess = Record<Feature, boolean>;

/** Which of those a business may use: a feature is open only while its source is enabled. A business gets a Google Sheet source switched off. */
export async function featureAccess(db: Db, tenantId: string): Promise<FeatureAccess> {
  const rows = await withTenant(db, tenantId, (tx) => tx.select({ type: tenantSources.type, enabled: tenantSources.enabled }).from(tenantSources).where(eq(tenantSources.tenantId, tenantId)));
  const on = (type: string) => rows.some((r) => r.type === type && r.enabled);
  return { quick_add: on("quick_add"), csv: on("csv"), sheet: on("sheet") };
}

export const baseUrl = () => (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");

/** The business's kind, services and private form, for the pages that edit or use them. */
export interface Profile {
  name: string;
  businessType: BusinessType;
  services: string[];
  formConfig: FormConfig;
  aiQuick: AiQuickCache | null;
  autoReply: boolean;
  replyTemplateSet: boolean;
  resolvedTemplateSet: boolean;
}

export async function loadProfile(db: Db, tenantId: string): Promise<Profile> {
  return withTenant(db, tenantId, async (tx) => {
    const [tenant] = await tx.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, tenantId));
    const [settings] = await tx.select().from(tenantSettings).where(eq(tenantSettings.tenantId, tenantId));
    const [whatsapp] = await tx.select({ reply: tenantWhatsapp.replyTemplate, resolved: tenantWhatsapp.resolvedTemplate }).from(tenantWhatsapp).where(eq(tenantWhatsapp.tenantId, tenantId));
    return {
      name: tenant?.name ?? "Your business",
      businessType: businessTypeOf(settings?.businessType),
      services: settings?.services ?? [],
      formConfig: settings?.formConfig ?? {},
      aiQuick: settings?.aiQuick ?? null,
      autoReply: settings?.autoReply ?? true,
      replyTemplateSet: Boolean(whatsapp?.reply),
      resolvedTemplateSet: Boolean(whatsapp?.resolved),
    };
  });
}
