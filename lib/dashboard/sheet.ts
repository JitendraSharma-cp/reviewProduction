import { and, eq } from "drizzle-orm";
import { audit } from "@/lib/audit";
import { tenantSources } from "@/lib/db/schema";
import { withTenant, type Db } from "@/lib/db/tenant";
import { newSourceCredentials } from "@/lib/intake/credentials";
import { LOCKED_MESSAGE } from "@/lib/intake/sources";

/**
 * A business that keeps its customers in a Google Sheet connects the script in connectors/google-sheet. It gets its own source
 * (key and secret), separate from the webhook source, so changing one never breaks the other. The secret is shown once:
 * only its hash is stored. Doing this again makes a new secret and the old one stops working at once.
 */

export interface SheetConnection {
  publicKey: string;
  /** Present only right after it was created or replaced. */
  secret?: string;
  created: boolean;
}

export async function connectSheet(db: Db, tenantId: string, actor: string, options: { rotate?: boolean } = {}): Promise<SheetConnection> {
  return withTenant(db, tenantId, async (tx) => {
    const [existing] = await tx
      .select({ id: tenantSources.id, publicKey: tenantSources.publicKey, enabled: tenantSources.enabled, secretHash: tenantSources.secretHash })
      .from(tenantSources)
      .where(and(eq(tenantSources.tenantId, tenantId), eq(tenantSources.type, "sheet")))
      .limit(1);
    // The source is made by a super admin when it enables the feature. No source, or one that is off, means locked.
    if (!existing || !existing.enabled) throw new Error(LOCKED_MESSAGE);
    const firstSecret = !existing.secretHash;
    if (!firstSecret && !options.rotate) return { publicKey: existing.publicKey, created: false };
    const creds = newSourceCredentials();
    await tx.update(tenantSources).set({ secretHash: creds.secretHash }).where(eq(tenantSources.id, existing.id));
    await audit(tx, tenantId, actor, firstSecret ? "source.secret_created" : "source.secret_rotated", "tenant_source", existing.id, { type: "sheet" });
    return { publicKey: existing.publicKey, secret: creds.secret, created: firstSecret };
  });
}

/** The address the sheet script posts to. */
export function webhookUrl(baseUrl: string, publicKey: string): string {
  return `${baseUrl.replace(/\/$/, "")}/api/w/${publicKey}`;
}

export async function sheetSource(db: Db, tenantId: string): Promise<{ publicKey: string; hasSecret: boolean } | null> {
  return withTenant(db, tenantId, async (tx) => {
    const [row] = await tx.select({ publicKey: tenantSources.publicKey, secretHash: tenantSources.secretHash }).from(tenantSources).where(and(eq(tenantSources.tenantId, tenantId), eq(tenantSources.type, "sheet"))).limit(1);
    return row ? { publicKey: row.publicKey, hasSecret: Boolean(row.secretHash) } : null;
  });
}
