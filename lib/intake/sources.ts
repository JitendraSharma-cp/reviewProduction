import type { Pool } from "pg";

/** Anything that can run a query: a pool for the owner role or for the super admin role. */
export type Queryable = Pick<Pool, "query">;
import { and, eq } from "drizzle-orm";
import { newSourceCredentials } from "./credentials";
import { tenantSources } from "@/lib/db/schema";
import { withTenant, type Db } from "@/lib/db/tenant";
import type { FieldMapping } from "./fields";
import type { IntakeSource } from "./pipeline";

/** Inputs every tenant gets. The first needs a secret; the rest are used from inside the app or by customers. */
const DEFAULTS = [
  { type: "webhook", name: "Webhook", rule: {}, withSecret: true },
  { type: "quick_add", name: "Quick add", rule: { acceptAll: true }, withSecret: false },
  { type: "csv", name: "File import", rule: { acceptAll: true }, withSecret: false },
  { type: "qr_form", name: "QR / link form", rule: { acceptAll: true }, withSecret: false },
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
    await owner.query("insert into tenant_sources (tenant_id, type, name, public_key, secret_hash, trigger_rule) values ($1, $2, $3, $4, $5, $6)", [
      tenantId,
      def.type,
      def.name,
      creds.publicKey,
      def.withSecret ? creds.secretHash : null,
      JSON.stringify(def.rule),
    ]);
    created.push(def.type);
    if (def.withSecret) {
      webhookSecret = creds.secret;
      webhookKey = creds.publicKey;
    }
  }
  return { created, webhookSecret, webhookKey };
}

/** What a business sees when it uses a feature the super admin has turned off. */
export const LOCKED_MESSAGE = "This is locked for your business. Ask your provider to enable it.";

/** A tenant's own source of a given kind, read as the tenant. */
export async function loadTenantSource(db: Db, tenantId: string, type: "quick_add" | "csv" | "qr_form"): Promise<IntakeSource> {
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
    defaultCountry: row.defaultCountry,
  };
}
