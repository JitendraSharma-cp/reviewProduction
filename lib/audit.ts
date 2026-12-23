import { auditLog } from "@/lib/db/schema";
import type { TenantTx } from "@/lib/db/tenant";

/** Adds a line to the audit log. The application role can add lines but never change or delete them. */
export async function audit(tx: TenantTx, tenantId: string, actor: string, action: string, entity: string, entityId: string | null, after?: Record<string, unknown>) {
  await tx.insert(auditLog).values({ tenantId, actor, action, entity, entityId, after: after ?? null });
}
