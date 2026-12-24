import { and, eq } from "drizzle-orm";
import { audit } from "@/lib/audit";
import { tenantSources, inboxEvents } from "@/lib/db/schema";
import { withTenant, type Db } from "@/lib/db/tenant";
import type { FieldMapping } from "@/lib/intake/fields";
import { replayEvent, type IntakeResult } from "@/lib/intake/pipeline";

/** Reprocesses a stored event with the source's current mapping and trigger rule, for the "Replay" button. */
export async function replayStoredEvent(db: Db, tenantId: string, eventId: string, actor: string): Promise<IntakeResult | null> {
  const source = await withTenant(db, tenantId, async (tx) => {
    const [event] = await tx.select({ sourceId: inboxEvents.sourceId }).from(inboxEvents).where(and(eq(inboxEvents.tenantId, tenantId), eq(inboxEvents.id, eventId)));
    if (!event) return null;
    const [row] = await tx.select().from(tenantSources).where(and(eq(tenantSources.tenantId, tenantId), eq(tenantSources.id, event.sourceId)));
    return row ?? null;
  });
  if (!source) return null;
  const result = await replayEvent(db, { sourceId: source.id, tenantId, fieldMapping: (source.fieldMapping ?? {}) as FieldMapping, triggerRule: source.triggerRule, defaultCountry: source.defaultCountry }, eventId);
  await withTenant(db, tenantId, (tx) => audit(tx, tenantId, actor, "event.replayed", "inbox_event", eventId, { outcome: result.outcome }));
  return result;
}
