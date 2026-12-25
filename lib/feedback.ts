import { and, eq, inArray, like } from "drizzle-orm";
import { cleanNote } from "@/lib/ai/analysis";
import { audit } from "@/lib/audit";
import { customers, escalations, messageSends, reviewRequests, suppressions, tenants, tenantSettings, tenantWhatsapp } from "@/lib/db/schema";
import { withTenant, type Db } from "@/lib/db/tenant";
import { RESOLVED_JOB, resolvedJobKey } from "@/lib/jobs/names";
import { postgresQueue } from "@/lib/jobs/queue";
import { MAX_ATTEMPTS, type ClaimedJob, type JobOutcome } from "@/lib/jobs/tick";
import { googleReviewUrl } from "@/lib/links";
import { log } from "@/lib/log";
import type { WhatsAppClient } from "@/lib/whatsapp/client";
import { resolveSender, type Sender } from "@/lib/whatsapp/credentials";
import { claimSend } from "@/lib/whatsapp/outbox";

/**
 * What happens after the owner has been told about private feedback: an automatic apology goes to the customer and, once
 * the owner marks the problem resolved, one more message asks them for a review.
 *
 * WhatsApp only lets a business write first with an approved template, so both messages are templates set up in the
 * business's own WhatsApp account (wording in plan/14). Without a template nothing is sent; the reason is kept on the
 * feedback so the owner can see it and reply by hand.
 */

export const DEFAULT_APOLOGY = "We are sincerely sorry for the trouble you faced. We have noted it and our team is working on fixing it.";

const GREETING = /^(?:hi|hello|hey|dear|namaste)\b[^,!.:]{0,60}[,!.:]\s*/i;
// The AI's reply reaches a customer without anyone reading it first, so one that asks or offers anything is not used.
const UNSAFE = /https?:|www\.|\w\.(?:com|in|org|net)\b|@|\d{5,}|refund|discount|compensat|voucher|coupon|cash\s*back|money back|for free|free (?:meal|drink|service|visit|of)|complimentary|₹|\$|\brs\.?\s*\d|%/i;

/** The AI's suggested reply when it is safe to send as it is, otherwise the standard apology. */
export function safeReply(suggested: string | null | undefined): string {
  const text = cleanNote(suggested ?? "", 1000).replace(GREETING, "").trim();
  if (text.length < 20 || text.length > 400 || UNSAFE.test(text)) return DEFAULT_APOLOGY;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export interface FeedbackSendDeps {
  client: WhatsAppClient;
}

type Kind = "reply" | "resolved";
type Prepared = { stop: JobOutcome } | { send: { sender: Sender; to: string; bodyParams: string[]; buttonParams: string[]; sendId: string; text: string | null } };

const noteFor = (kind: Kind, note: string | null) => (kind === "reply" ? { replyNote: note } : { followupNote: note });

async function sendAfterFeedback(db: Db, job: ClaimedJob, deps: FeedbackSendDeps, kind: Kind): Promise<JobOutcome> {
  const escalationId = String(job.payload.escalationId ?? "");
  if (!escalationId) return { kind: "dead", error: "The job has no escalationId." };
  const tenantId = job.tenantId;
  const actor = "system:feedback";

  const prepared = await withTenant(db, tenantId, async (tx): Promise<Prepared> => {
    const [escalation] = await tx.select().from(escalations).where(eq(escalations.id, escalationId)).for("update");
    if (!escalation) return { stop: { kind: "dead", error: "The feedback no longer exists." } };
    const [request] = await tx.select().from(reviewRequests).where(eq(reviewRequests.id, escalation.requestId));
    const [customer] = request ? await tx.select().from(customers).where(eq(customers.id, request.customerId)) : [];
    if (!request || !customer) return { stop: { kind: "dead", error: "The request or the customer no longer exists." } };
    const [tenant] = await tx.select({ name: tenants.name, status: tenants.status }).from(tenants);
    const [settings] = await tx.select().from(tenantSettings);

    /** Nothing to send, and not an error: keep the reason where the owner can see it. */
    const skip = async (reason: string): Promise<Prepared> => {
      await tx.update(escalations).set(noteFor(kind, reason)).where(eq(escalations.id, escalationId));
      return { stop: { kind: "done" } };
    };
    if (kind === "reply" && !settings?.autoReply) return skip("Automatic replies are switched off.");
    if (kind === "reply" && escalation.resolvedAt) return skip("It was already marked resolved, so no apology was sent.");
    if (tenant?.status !== "active" || !settings?.sendingEnabled) return skip("Sending is switched off.");
    const [stopped] = await tx.select({ id: suppressions.id }).from(suppressions).where(eq(suppressions.phone, customer.phone));
    if (stopped) return skip("The customer asked not to be messaged.");
    const [whatsapp] = await tx.select().from(tenantWhatsapp);
    const resolved = await resolveSender(tx, tenantId, whatsapp, actor, kind);
    if (!resolved.ok) return skip(resolved.reason);
    if (kind === "resolved" && !googleReviewUrl(settings.googlePlaceId)) return skip("No Google Place ID is set, so the review button would lead nowhere.");

    const claim = await claimSend(tx, { tenantId, requestId: request.id, prefix: `${kind}:${escalationId}:`, template: resolved.sender.template });
    if (claim.kind === "already_sent") return { stop: { kind: "done" } };
    if (claim.kind === "in_flight") return { stop: { kind: "retry", error: "A send is already in progress.", delaySeconds: 60 } };
    if (claim.kind === "unknown") return skip("An earlier send never reported back. Check WhatsApp before sending again.");

    // The rule-based summary's reply promises a call back, which nobody may make, so it is never sent by itself.
    const text = kind === "reply" ? (escalation.aiSource && escalation.aiSource !== "rule-based" ? safeReply(escalation.suggestedReply) : DEFAULT_APOLOGY) : null;
    return {
      send: {
        sender: resolved.sender,
        to: customer.phone,
        bodyParams: text === null ? [customer.name, tenant.name] : [customer.name, tenant.name, text],
        buttonParams: kind === "resolved" ? [request.linkToken] : [],
        sendId: claim.sendId,
        text,
      },
    };
  });
  if ("stop" in prepared) return prepared.stop;

  const { sender, to, bodyParams, buttonParams, sendId, text } = prepared.send;
  const result = await deps.client.sendTemplate({ phoneNumberId: sender.phoneNumberId, token: sender.token, to, template: sender.template, bodyParams, buttonParams });

  return withTenant(db, tenantId, async (tx): Promise<JobOutcome> => {
    const record = (values: Partial<typeof escalations.$inferInsert>) => tx.update(escalations).set(values).where(eq(escalations.id, escalationId));
    if (result.kind === "sent") {
      await tx.update(messageSends).set({ status: "sent", providerMessageId: result.messageId, error: null, updatedAt: new Date() }).where(eq(messageSends.id, sendId));
      await record(kind === "reply" ? { replyText: text, replyNote: null } : { followupNote: null });
      return { kind: "done" };
    }
    if (result.kind === "unknown") {
      await tx.update(messageSends).set({ status: "unknown", error: result.message, updatedAt: new Date() }).where(eq(messageSends.id, sendId));
      await record(noteFor(kind, "WhatsApp did not answer, so it may or may not have been sent."));
      await audit(tx, tenantId, actor, `${kind}.unknown`, "escalation", escalationId, { reason: result.message });
      return { kind: "done" };
    }
    await tx.update(messageSends).set({ status: "failed", error: result.message, updatedAt: new Date() }).where(eq(messageSends.id, sendId));
    if (result.retryable && job.attempts < MAX_ATTEMPTS) return { kind: "retry", error: result.message };
    await record(noteFor(kind, `WhatsApp refused it: ${result.message}`.slice(0, 300)));
    log("warn", "feedback message not sent", { tenantId, escalationId, kind, reason: result.message });
    return { kind: "dead", error: result.message };
  });
}

export const customerReplyJob = (db: Db, job: ClaimedJob, deps: FeedbackSendDeps) => sendAfterFeedback(db, job, deps, "reply");
export const resolvedFollowupJob = (db: Db, job: ClaimedJob, deps: FeedbackSendDeps) => sendAfterFeedback(db, job, deps, "resolved");

export type ResolveResult = { ok: true; followUp: "scheduled" | "none" } | { ok: false; reason: string };

/**
 * The owner has dealt with the problem. With `notify`, the "resolved, please leave a review" message is scheduled, unless
 * one already went out; calling it again after a skipped or failed one tries again.
 */
export async function resolveFeedback(db: Db, tenantId: string, escalationId: string, actor: string, options: { notify: boolean }): Promise<ResolveResult> {
  return withTenant(db, tenantId, async (tx): Promise<ResolveResult> => {
    const [escalation] = await tx
      .select()
      .from(escalations)
      .where(and(eq(escalations.tenantId, tenantId), eq(escalations.id, escalationId)))
      .for("update");
    if (!escalation) return { ok: false, reason: "That feedback could not be found." };

    if (!escalation.resolvedAt) {
      await tx.update(escalations).set({ resolvedAt: new Date(), resolvedBy: actor }).where(eq(escalations.id, escalationId));
      await tx
        .update(reviewRequests)
        .set({ status: "resolved" })
        .where(and(eq(reviewRequests.id, escalation.requestId), inArray(reviewRequests.status, ["sent", "link_opened", "escalated"])));
      await audit(tx, tenantId, actor, "feedback.resolved", "escalation", escalationId, { notify: options.notify });
    }
    if (!options.notify) return { ok: true, followUp: "none" };

    const gone = await tx
      .select({ id: messageSends.id })
      .from(messageSends)
      .where(and(eq(messageSends.requestId, escalation.requestId), like(messageSends.sendKey, `resolved:${escalationId}:%`), inArray(messageSends.status, ["sent", "delivered", "read"])));
    if (gone.length) return { ok: true, followUp: "none" };
    await postgresQueue.reschedule(tx, { key: resolvedJobKey(escalationId), tenantId, type: RESOLVED_JOB, runAt: new Date(), payload: { escalationId } });
    return { ok: true, followUp: "scheduled" };
  });
}
