import { and, eq, inArray } from "drizzle-orm";
import { audit } from "@/lib/audit";
import { customers, messageSends, reviewRequests, suppressions, tenants, tenantSettings, tenantWhatsapp } from "@/lib/db/schema";
import { withTenant, type Db, type TenantTx } from "@/lib/db/tenant";
import { sendKeyFor } from "@/lib/jobs/names";
import { MAX_ATTEMPTS, type ClaimedJob, type JobOutcome } from "@/lib/jobs/tick";
import { log } from "@/lib/log";
import type { WhatsAppClient } from "./client";
import { resolveSender, type Sender } from "./credentials";

/**
 * The send job: one WhatsApp message for one review request, never twice.
 *
 * The order that makes it safe:
 *   1. In one transaction, check that the request should still go out and write a `message_sends` row ("queued").
 *      Its key is unique per request and attempt, so a second worker cannot add a competing one.
 *   2. Call WhatsApp, outside any transaction.
 *   3. In a second transaction, record what happened.
 * If we die between 2 and 3, the row stays "queued". The next run sees it and does NOT send again: it records the outcome
 * as unknown and leaves it for a person to check. A lost message is a smaller harm than a customer asked twice.
 */

export interface SenderDeps {
  client: WhatsAppClient;
}

/** A "queued" row younger than this may still belong to a worker that is mid-call. */
const IN_FLIGHT_SECONDS = 180;

type Prepared =
  | { stop: JobOutcome }
  | { send: { sender: Sender; to: string; bodyParams: string[]; buttonParam: string; sendId: string } };

export async function sendRequestJob(db: Db, job: ClaimedJob, deps: SenderDeps): Promise<JobOutcome> {
  const requestId = String(job.payload.requestId ?? "");
  if (!requestId) return { kind: "dead", error: "The job has no requestId." };

  const prepared = await withTenant(db, job.tenantId, (tx) => prepare(tx, job, requestId));
  if ("stop" in prepared) return prepared.stop;

  const { sender, to, bodyParams, buttonParam, sendId } = prepared.send;
  const result = await deps.client.sendTemplate({
    phoneNumberId: sender.phoneNumberId,
    token: sender.token,
    to,
    template: sender.template,
    bodyParams,
    buttonParams: [buttonParam, buttonParam],
  });

  return withTenant(db, job.tenantId, async (tx): Promise<JobOutcome> => {
    if (result.kind === "sent") {
      await tx.update(messageSends).set({ status: "sent", providerMessageId: result.messageId, error: null, updatedAt: new Date() }).where(eq(messageSends.id, sendId));
      await tx.update(reviewRequests).set({ status: "sent" }).where(eq(reviewRequests.id, requestId));
      return { kind: "done" };
    }
    if (result.kind === "unknown") {
      await tx.update(messageSends).set({ status: "unknown", error: result.message, updatedAt: new Date() }).where(eq(messageSends.id, sendId));
      await tx.update(reviewRequests).set({ status: "failed" }).where(eq(reviewRequests.id, requestId));
      await audit(tx, job.tenantId, "system:sender", "send.unknown", "review_request", requestId, { reason: result.message });
      log("warn", "send outcome unknown", { tenantId: job.tenantId, requestId });
      return { kind: "done" };
    }
    await tx.update(messageSends).set({ status: "failed", error: result.message, updatedAt: new Date() }).where(eq(messageSends.id, sendId));
    if (result.retryable && job.attempts < MAX_ATTEMPTS) return { kind: "retry", error: result.message };
    await tx.update(reviewRequests).set({ status: "failed" }).where(eq(reviewRequests.id, requestId));
    return { kind: "dead", error: result.message };
  });
}

async function prepare(tx: TenantTx, job: ClaimedJob, requestId: string): Promise<Prepared> {
  const tenantId = job.tenantId;
  const [request] = await tx.select().from(reviewRequests).where(eq(reviewRequests.id, requestId)).for("update");
  if (!request) return { stop: { kind: "dead", error: "The request no longer exists." } };
  // Cancelled, held, already sent, escalated...: nothing to do, and that is not an error.
  if (request.status !== "scheduled") return { stop: { kind: "done" } };

  const hold = async (reason: string): Promise<Prepared> => {
    await tx.update(reviewRequests).set({ status: "held" }).where(eq(reviewRequests.id, requestId));
    await audit(tx, tenantId, "system:sender", "send.held", "review_request", requestId, { reason });
    return { stop: { kind: "done" } };
  };

  const [tenant] = await tx.select({ name: tenants.name, status: tenants.status }).from(tenants);
  const [settings] = await tx.select().from(tenantSettings);
  if (tenant?.status !== "active") return hold("The business is paused.");
  if (!settings?.sendingEnabled) return hold("Sending is switched off for this business.");

  const [customer] = await tx.select().from(customers).where(eq(customers.id, request.customerId));
  if (!customer) return { stop: { kind: "dead", error: "The customer no longer exists." } };

  // The customer may have written STOP since the request was made.
  const [stopped] = await tx.select({ id: suppressions.id }).from(suppressions).where(eq(suppressions.phone, customer.phone));
  if (stopped) {
    await tx.update(reviewRequests).set({ status: "cancelled" }).where(eq(reviewRequests.id, requestId));
    await audit(tx, tenantId, "system:sender", "send.cancelled", "review_request", requestId, { reason: "The customer asked not to be messaged." });
    return { stop: { kind: "done" } };
  }

  const earlier = await tx.select().from(messageSends).where(eq(messageSends.requestId, requestId));
  if (earlier.some((m) => ["sent", "delivered", "read"].includes(m.status))) {
    await tx.update(reviewRequests).set({ status: "sent" }).where(eq(reviewRequests.id, requestId));
    return { stop: { kind: "done" } };
  }
  const pending = earlier.filter((m) => m.status === "queued" || m.status === "unknown");
  if (pending.length) {
    const fresh = pending.some((m) => m.status === "queued" && Date.now() - m.createdAt.getTime() < IN_FLIGHT_SECONDS * 1000);
    // Another worker may be in the middle of the call. Look again shortly, without sending.
    if (fresh) return { stop: { kind: "retry", error: "A send is already in progress.", delaySeconds: 60 } };
    await tx.update(messageSends).set({ status: "unknown", updatedAt: new Date() }).where(and(eq(messageSends.requestId, requestId), inArray(messageSends.status, ["queued"])));
    await tx.update(reviewRequests).set({ status: "failed" }).where(eq(reviewRequests.id, requestId));
    await audit(tx, tenantId, "system:sender", "send.unknown", "review_request", requestId, { reason: "An earlier send never reported back. Not sent again; check WhatsApp before resending." });
    return { stop: { kind: "done" } };
  }

  const [whatsapp] = await tx.select().from(tenantWhatsapp);
  const resolved = await resolveSender(tx, tenantId, whatsapp, "system:sender");
  if (!resolved.ok) return hold(resolved.reason);

  const attempt = earlier.length + 1;
  const [row] = await tx
    .insert(messageSends)
    .values({ tenantId, requestId, sendKey: sendKeyFor(requestId, attempt), template: resolved.sender.template, status: "queued" })
    .onConflictDoNothing({ target: [messageSends.tenantId, messageSends.sendKey] })
    .returning({ id: messageSends.id });
  // Someone else wrote this attempt first. Do not send; the next run will sort it out.
  if (!row) return { stop: { kind: "retry", error: "Another worker is sending this.", delaySeconds: 60 } };

  return {
    send: {
      sender: resolved.sender,
      to: customer.phone,
      bodyParams: [customer.name, request.serviceLabel || tenant.name],
      buttonParam: request.linkToken,
      sendId: row.id,
    },
  };
}
