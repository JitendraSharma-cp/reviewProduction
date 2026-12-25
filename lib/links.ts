import { and, eq, sql } from "drizzle-orm";
import { customers, linkEvents, reviewRequests, tenants, tenantSettings } from "@/lib/db/schema";
import { withTenant, type Db } from "@/lib/db/tenant";
import { businessTypeOf, type AiQuickCache, type BusinessType, type FormConfig } from "@/lib/form";

/**
 * What the two buttons in the customer's message point at. The token is 128 random bits: it is the only thing that says
 * which business and which customer a visit belongs to, so it is checked for shape before it touches the database.
 */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{22,64}$/;

/** Link-preview fetchers and crawlers open links the customer never tapped, so their visits are not counted. */
export const BOT_PATTERN = /bot|crawl|spider|preview|facebookexternalhit|whatsapp\/|slurp|headless|curl|wget|python-requests|go-http-client/i;

export interface LinkContext {
  tenantId: string;
  requestId: string;
  customerName: string;
  business: string;
  service: string;
  status: string;
  googlePlaceId: string | null;
  /** False when the sender gave no name and the business's stand-in was stored. */
  nameKnown: boolean;
  businessType: BusinessType;
  formConfig: FormConfig;
  aiQuick: AiQuickCache | null;
}

/** Finds the request a link belongs to, without knowing the business first (through the one allowed lookup). */
export async function loadLink(db: Db, token: string): Promise<LinkContext | null> {
  if (!TOKEN_PATTERN.test(token)) return null;
  const found = await db.execute(sql`select * from resolve_link(${token})`);
  const row = found.rows[0] as { request_id: string; tenant_id: string } | undefined;
  if (!row) return null;

  return withTenant(db, row.tenant_id, async (tx) => {
    const [request] = await tx.select().from(reviewRequests).where(eq(reviewRequests.id, row.request_id));
    if (!request) return null;
    const [customer] = await tx.select({ name: customers.name }).from(customers).where(eq(customers.id, request.customerId));
    const [tenant] = await tx.select({ name: tenants.name, status: tenants.status }).from(tenants);
    if (!customer || !tenant || tenant.status !== "active") return null;
    const [settings] = await tx
      .select({
        placeId: tenantSettings.googlePlaceId,
        defaultService: tenantSettings.defaultServiceLabel,
        defaultName: tenantSettings.defaultCustomerName,
        businessType: tenantSettings.businessType,
        formConfig: tenantSettings.formConfig,
        aiQuick: tenantSettings.aiQuick,
      })
      .from(tenantSettings);
    return {
      tenantId: row.tenant_id,
      requestId: request.id,
      customerName: customer.name,
      business: tenant.name,
      service: request.serviceLabel ?? settings?.defaultService ?? tenant.name,
      status: request.status,
      googlePlaceId: settings?.placeId ?? null,
      nameKnown: customer.name.trim().toLowerCase() !== (settings?.defaultName ?? "there").trim().toLowerCase(),
      businessType: businessTypeOf(settings?.businessType),
      formConfig: settings?.formConfig ?? {},
      aiQuick: settings?.aiQuick ?? null,
    };
  });
}

/** Google's "write a review" page for a business, or null when the Place ID is missing or does not look like one. */
export function googleReviewUrl(placeId: string | null): string | null {
  if (!placeId || !/^[A-Za-z0-9_-]{10,200}$/.test(placeId)) return null;
  return `https://search.google.com/local/writereview?placeid=${encodeURIComponent(placeId)}`;
}

/**
 * Notes that the review link was opened. This is all it can say: Google does not tell us whether a review was then
 * written. A request that was already escalated stays escalated.
 */
export async function recordReviewOpen(db: Db, tenantId: string, requestId: string): Promise<void> {
  await withTenant(db, tenantId, async (tx) => {
    await tx.insert(linkEvents).values({ tenantId, requestId, kind: "review" });
    await tx.update(reviewRequests).set({ status: "link_opened" }).where(and(eq(reviewRequests.id, requestId), eq(reviewRequests.status, "sent")));
  });
}

/** Notes that the private feedback page was opened, whether or not anything was written there. */
export async function recordPrivateOpen(db: Db, tenantId: string, requestId: string): Promise<void> {
  await withTenant(db, tenantId, (tx) => tx.insert(linkEvents).values({ tenantId, requestId, kind: "private" }));
}
