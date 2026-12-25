import { and, eq } from "drizzle-orm";
import { tenants, tenantSettings, tenantSources } from "@/lib/db/schema";
import { withTenant, type Db } from "@/lib/db/tenant";
import { previewPayload, type Preview } from "@/lib/intake/preview";

const MAX_SAMPLE_BYTES = 20_000;

/** Reads a business's source and settings, and says what a pasted sample payload would do. Nothing is stored or sent. */
export async function previewSample(db: Db, tenantId: string, sourceId: string, sample: string): Promise<{ preview: Preview } | { error: string }> {
  if (!sample.trim()) return { error: "Paste a sample payload first." };
  if (Buffer.byteLength(sample) > MAX_SAMPLE_BYTES) return { error: "That sample is too large. Paste a single event." };
  let payload: unknown;
  try {
    payload = JSON.parse(sample);
  } catch {
    return { error: "The sample is not valid JSON." };
  }
  const found = await withTenant(db, tenantId, async (tx) => {
    // The admin connection can read every business, so each query names this one.
    const [source] = await tx.select().from(tenantSources).where(and(eq(tenantSources.tenantId, tenantId), eq(tenantSources.id, sourceId)));
    const [settings] = await tx.select().from(tenantSettings).where(eq(tenantSettings.tenantId, tenantId));
    const [tenant] = await tx.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, tenantId));
    return { source, settings, tenant };
  });
  if (!found.source || !found.tenant) return { error: "No such source." };
  return {
    preview: previewPayload({
      payload,
      mapping: found.source.fieldMapping ?? {},
      trigger: found.source.triggerRule,
      defaultCountry: found.settings?.defaultCountry ?? "IN",
      standInName: found.settings?.defaultCustomerName ?? "there",
      defaultService: found.settings?.defaultServiceLabel ?? null,
      businessName: found.tenant.name,
    }),
  };
}
