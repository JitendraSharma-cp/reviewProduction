import { and, eq, inArray, like } from "drizzle-orm";
import { messageSends } from "@/lib/db/schema";
import type { TenantTx } from "@/lib/db/tenant";

/**
 * The "write before you call" half of sending, shared by every kind of message (the customer's review request, the
 * owner's alert). One kind of message is one `prefix` such as `req:<id>:` or `alert:<id>:`; each attempt is the prefix plus
 * its number, and the (tenant, send_key) pair is unique, so two workers cannot both claim the same attempt.
 *
 *   already_sent  a send of this kind went through (or was delivered/read): do not send.
 *   in_flight     another worker is in the middle of the call, or just claimed it: look again later, do not send.
 *   unknown       an earlier attempt never reported back, or timed out. It is now marked unknown. Do not send again by
 *                 itself: the message may have gone, and a duplicate is worse than a late check by a person.
 *   go            a fresh `queued` row was written; call WhatsApp, then record the outcome on `sendId`.
 */
export type Claim = { kind: "already_sent" } | { kind: "in_flight" } | { kind: "unknown" } | { kind: "go"; sendId: string; attempt: number };

/** A "queued" row younger than this may still belong to a worker that is mid-call. */
const IN_FLIGHT_SECONDS = 180;

export async function claimSend(tx: TenantTx, args: { tenantId: string; requestId: string; prefix: string; template: string }): Promise<Claim> {
  const { tenantId, requestId, prefix, template } = args;
  const earlier = await tx.select().from(messageSends).where(and(eq(messageSends.requestId, requestId), like(messageSends.sendKey, `${prefix}%`)));

  if (earlier.some((m) => ["sent", "delivered", "read"].includes(m.status))) return { kind: "already_sent" };

  const pending = earlier.filter((m) => m.status === "queued" || m.status === "unknown");
  if (pending.length) {
    const fresh = pending.some((m) => m.status === "queued" && Date.now() - m.createdAt.getTime() < IN_FLIGHT_SECONDS * 1000);
    if (fresh) return { kind: "in_flight" };
    await tx
      .update(messageSends)
      .set({ status: "unknown", updatedAt: new Date() })
      .where(and(eq(messageSends.requestId, requestId), like(messageSends.sendKey, `${prefix}%`), inArray(messageSends.status, ["queued"])));
    return { kind: "unknown" };
  }

  const attempt = earlier.length + 1;
  const [row] = await tx
    .insert(messageSends)
    .values({ tenantId, requestId, sendKey: `${prefix}${attempt}`, template, status: "queued" })
    .onConflictDoNothing({ target: [messageSends.tenantId, messageSends.sendKey] })
    .returning({ id: messageSends.id });
  // Someone else wrote this attempt first.
  return row ? { kind: "go", sendId: row.id, attempt } : { kind: "in_flight" };
}
