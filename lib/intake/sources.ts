import type { Pool } from "pg";

/** Anything that can run a query: a pool for the owner role or for the super admin role. */
export type Queryable = Pick<Pool, "query">;
import { and, eq } from "drizzle-orm";
import { newSourceCredentials } from "./credentials";
import { tenantSettings, tenantSources } from "@/lib/db/schema";
import { withTenant, type Db } from "@/lib/db/tenant";
import type { FieldMapping } from "./fields";
import type { IntakeSource } from "./pipeline";

/**
 * Inputs every tenant gets. The webhook is made with a secret. The rest are used from inside the app. The Google Sheet source
 * is made switched off and without a secret: a super admin enables it for the businesses that should have it, and the owner
 * then makes the secret from the Google Sheet page. A business without it enabled sees the page locked.
 */
const DEFAULTS = [
  { type: "webhook", name: "Webhook", rule: {}, withSecret: true, enabled: true },
  { type: "quick_add", name: "Quick add", rule: { acceptAll: true }, withSecret: false, enabled: true },
  { type: "csv", name: "File import", rule: { acceptAll: true }, withSecret: false, enabled: true },
  { type: "sheet", name: "Google Sheet", rule: { acceptAll: true }, withSecret: false, enabled: false },
] as const;

/**
 * Makes sure a tenant has every default source, as the table owner. Existing ones are left alone.
 * Returns the secret of a webhook source only when it had to create one (it is never stored in plain text).
 */
export async function ensureDefaultSources(owner: Queryable, tenantId: string): Promise<{ created: string[]; webhookSecret?: string; webhookKey?: string }> {
  const have = new Set((await owner.query("select type from tenant_sources where tenant_id = $1", [tenantId])).rows.map((r) => r.type as string));
  const created: string[] = [];
  let webhookSecret: string | undefined;
  let webhookKey: string | undefined;
  for (const def of DEFAULTS) {
    if (have.has(def.type)) continue;
    const creds = newSourceCredentials();
    await owner.query("insert into tenant_sources (tenant_id, type, name, public_key, secret_hash, trigger_rule, enabled) values ($1, $2, $3, $4, $5, $6, $7)", [
      tenantId,
      def.type,
      def.name,
      creds.publicKey,
      def.withSecret ? creds.secretHash : null,
      JSON.stringify(def.rule),
      def.enabled,
    ]);
    created.push(def.type);
    if (def.withSecret) {
      webhookSecret = creds.secret;
      webhookKey = creds.publicKey;
    }
  }
  return { created, webhookSecret, webhookKey };
}

/** The country assumed for a phone number with no country code: the business's own choice, India unless it set another. */
export async function loadDefaultCountry(db: Db, tenantId: string): Promise<string> {
  const [row] = await withTenant(db, tenantId, (tx) => tx.select({ country: tenantSettings.defaultCountry }).from(tenantSettings).where(eq(tenantSettings.tenantId, tenantId)));
  return row?.country ?? "IN";
}

/** What a business sees when it uses a feature the super admin has turned off. */
export const LOCKED_MESSAGE = "This is locked for your business. Ask your provider to enable it.";

/** A tenant's own source of a given kind, read as the tenant. */
export async function loadTenantSource(db: Db, tenantId: string, type: "quick_add" | "csv"): Promise<IntakeSource> {
  const [row] = await withTenant(db, tenantId, (tx) =>
    tx
      .select()
      .from(tenantSources)
      .where(and(eq(tenantSources.type, type), eq(tenantSources.enabled, true)))
      .limit(1)
  );
  if (!row) throw new Error(LOCKED_MESSAGE);
  return {
    sourceId: row.id,
    tenantId,
    fieldMapping: (row.fieldMapping ?? {}) as FieldMapping,
    triggerRule: row.triggerRule,
  };
}
