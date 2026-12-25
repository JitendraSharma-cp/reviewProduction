import { eq } from "drizzle-orm";
import { audit } from "@/lib/audit";
import { cleanNote, ruleBasedAnalysis, type Analyzer } from "@/lib/ai/analysis";
import { analyzerFromConfig, loadAiConfig, type AnalyzerFactory } from "@/lib/ai/config";
import { customers, escalations, messageSends, reviewRequests, tenants, tenantSettings, tenantWhatsapp } from "@/lib/db/schema";
import { withTenant, type Db } from "@/lib/db/tenant";
import { ESCALATION_JOB, escalationJobKey, REPLY_JOB, replyJobKey } from "@/lib/jobs/names";
import { postgresQueue } from "@/lib/jobs/queue";
import { MAX_ATTEMPTS, type ClaimedJob, type JobOutcome } from "@/lib/jobs/tick";
import { loadLink } from "@/lib/links";
import { log } from "@/lib/log";
import { hit } from "@/lib/ratelimit";
import type { WhatsAppClient } from "@/lib/whatsapp/client";
import { resolveSender } from "@/lib/whatsapp/credentials";
import { claimSend } from "@/lib/whatsapp/outbox";

/**
 * Private feedback: the customer tapped "Tell us privately" and filled in a short form.
 *
 * Two steps, so that nothing is ever lost and the customer never waits for an AI:
 *   1. submitPrivateFeedback saves the feedback, marks the request escalated, and schedules a job. The customer sees
 *      "thank you" at once.
 *   2. escalationJob (run by the tick) writes the summary, with the AI or with the rule-based fallback, queues the
 *      automatic apology to the customer (see feedback.ts), and alerts the owner on WhatsApp, never twice and with
 *      retries, exactly like the review request itself.
 */

export type FeedbackOutcome =
  | { ok: true }
  | { ok: false; status: 400 | 404 | 409 | 429; message: string; retryAfter?: number };

export interface FeedbackDeps {
  /** A hash of the visitor's address, from clientKey(). */
  visitor: string;
  /** Length of the per-visitor window in seconds (default 10 minutes). Only tests change it. */
  visitorWindowSeconds?: number;
}

// The link is only meant to be used after the message went out.
const OPEN_STATUSES = ["sent", "link_opened", "escalated"];

export async function submitPrivateFeedback(db: Db, token: string, input: { note?: unknown; website?: unknown }, deps: FeedbackDeps): Promise<FeedbackOutcome> {
  const link = await loadLink(db, token);
  if (!link) return { ok: false, status: 404, message: "This link is not valid." };

  // Bots fill every field. Pretend it worked, store nothing.
  if (typeof input.website === "string" && input.website.trim() !== "") return { ok: true };

  const perVisitor = await hit(db, `feedback:visitor:${deps.visitor}`, 10, deps.visitorWindowSeconds ?? 10 * 60);
  if (!perVisitor.allowed) return { ok: false, status: 429, message: "Too many tries. Please wait a few minutes.", retryAfter: perVisitor.retryAfter };
  // One link, one piece of feedback: the cap stops a leaked link being used to fill the owner's inbox.
  const perLink = await hit(db, `feedback:link:${link.requestId}`, 8, 24 * 60 * 60);
  if (!perLink.allowed) return { ok: false, status: 429, message: "This link has been used too many times.", retryAfter: perLink.retryAfter };

  if (link.status === "resolved") return { ok: false, status: 409, message: "Your earlier feedback has been handled. For anything new, please contact the business directly." };
  if (!OPEN_STATUSES.includes(link.status)) return { ok: false, status: 409, message: "This link is not ready yet." };

  const note = cleanNote(input.note);
  if (!note) return { ok: false, status: 400, message: "Please write a few words about what happened." };

  await withTenant(db, link.tenantId, async (tx) => {
    // Locked, so two submissions at once make one escalation.
    const [request] = await tx.select({ id: reviewRequests.id }).from(reviewRequests).where(eq(reviewRequests.id, link.requestId)).for("update");
    if (!request) return;
    const [existing] = await tx.select({ id: escalations.id }).from(escalations).where(eq(escalations.requestId, link.requestId)).limit(1);
    if (existing) return; // a second submission adds nothing; the first is already with the owner

    const [created] = await tx.insert(escalations).values({ tenantId: link.tenantId, requestId: link.requestId, note }).returning({ id: escalations.id });
    await tx.update(reviewRequests).set({ status: "escalated" }).where(eq(reviewRequests.id, link.requestId));
    await postgresQueue.schedule(tx, { key: escalationJobKey(created.id), tenantId: link.tenantId, type: ESCALATION_JOB, runAt: new Date(), payload: { escalationId: created.id } });
    await audit(tx, link.tenantId, "customer", "feedback.submitted", "escalation", created.id, { noteLength: note.length });
  });
  return { ok: true };
}

export interface EscalationDeps {
  /** Forces one analyzer for every business. Only tests set it: normally each business gets its own, from its settings. */
  analyzer?: Analyzer;
  /** Builds the analyzer for a business from its AI settings. Defaults to Gemini with the business's key or the platform's. */
  makeAnalyzer?: AnalyzerFactory;
  client: WhatsAppClient;
}

/** How much of the summary and the reply fits in a template parameter next to the template's own text. */
const SUMMARY_CHARS = 250;
const REPLY_CHARS = 350;

export async function escalationJob(db: Db, job: ClaimedJob, deps: EscalationDeps): Promise<JobOutcome> {
  const escalationId = String(job.payload.escalationId ?? "");
  if (!escalationId) return { kind: "dead", error: "The job has no escalationId." };
  const tenantId = job.tenantId;

  // 1. Read what is needed.
  const context = await withTenant(db, tenantId, async (tx) => {
    const [escalation] = await tx.select().from(escalations).where(eq(escalations.id, escalationId));
    if (!escalation) return null;
    const [request] = await tx.select().from(reviewRequests).where(eq(reviewRequests.id, escalation.requestId));
    const [customer] = request ? await tx.select({ name: customers.name, phone: customers.phone }).from(customers).where(eq(customers.id, request.customerId)) : [];
    const [tenant] = await tx.select({ name: tenants.name }).from(tenants);
    const [settings] = await tx.select({ ownerAlertPhone: tenantSettings.ownerAlertPhone, defaultServiceLabel: tenantSettings.defaultServiceLabel, defaultCustomerName: tenantSettings.defaultCustomerName }).from(tenantSettings);
    return { escalation, request, customer, tenant, ownerPhone: settings?.ownerAlertPhone ?? null, defaultService: settings?.defaultServiceLabel ?? null, defaultName: settings?.defaultCustomerName ?? "there" };
  });
  if (!context?.request || !context.customer) return { kind: "dead", error: "The feedback or its request no longer exists." };
  const { escalation, request, customer, tenant, ownerPhone } = context;
  const service = request.serviceLabel || context.defaultService || tenant?.name || "your visit";
  // The sender may have given no name, and the business's stand-in ("there") was stored instead. The owner is told who it
  // was by the end of the number, not by the stand-in.
  const nameGiven = customer.name.trim().toLowerCase() !== context.defaultName.trim().toLowerCase();
  const ownerLabel = nameGiven ? customer.name : `Customer ending ${customer.phone.slice(-4)}`;

  // 2. The summary, once. Never throws: the rule-based version is the floor.
  let analysis = escalation.aiSummary && escalation.urgency && escalation.suggestedReply ? { summary: escalation.aiSummary, urgency: escalation.urgency, suggestedReply: escalation.suggestedReply } : null;
  if (!analysis) {
    const input = { customerName: customer.name, nameGiven, service, note: escalation.note ?? "" };
    const analyzer = deps.analyzer ?? (deps.makeAnalyzer ?? analyzerFromConfig)(await withTenant(db, tenantId, (tx) => loadAiConfig(tx, tenantId, "system:escalation")));
    const result = await analyzer.analyze(input).catch((error) => ruleBasedAnalysis(input, error instanceof Error ? error.message : "The AI failed."));
    await withTenant(db, tenantId, (tx) =>
      tx.update(escalations).set({ aiSummary: result.summary, urgency: result.urgency, suggestedReply: result.suggestedReply, aiSource: result.source === "ai" ? (result.provider ? `${result.provider}:${result.model}` : result.model) : "rule-based" }).where(eq(escalations.id, escalationId))
    );
    analysis = { summary: result.summary, urgency: result.urgency, suggestedReply: result.suggestedReply };
  }

  // 3. The apology to the customer is its own job, so a failing reply never holds up the owner's alert. Scheduling it
  //    again on a retry changes nothing.
  await withTenant(db, tenantId, async (tx) => {
    const [settings] = await tx.select({ autoReply: tenantSettings.autoReply }).from(tenantSettings);
    const [whatsapp] = await tx.select({ template: tenantWhatsapp.replyTemplate }).from(tenantWhatsapp);
    const off = !settings?.autoReply ? "Automatic replies are switched off." : !whatsapp?.template ? "No auto-reply template is set for this business." : null;
    if (off) {
      if (!escalation.replyText && !escalation.replyNote) await tx.update(escalations).set({ replyNote: off }).where(eq(escalations.id, escalationId));
      return;
    }
    await postgresQueue.schedule(tx, { key: replyJobKey(escalationId), tenantId, type: REPLY_JOB, runAt: new Date(), payload: { escalationId } });
  });

  // 4. The alert to the owner.
  if (escalation.ownerAlertStatus === "sent" || escalation.ownerAlertStatus === "unknown") return { kind: "done" };
  const setAlert = (status: string) => withTenant(db, tenantId, (tx) => tx.update(escalations).set({ ownerAlertStatus: status }).where(eq(escalations.id, escalationId)));

  const prepared = await withTenant(db, tenantId, async (tx) => {
    if (!ownerPhone) return { stop: "not_configured" as const, reason: "No owner alert number is set for this business." };
    const [whatsapp] = await tx.select().from(tenantWhatsapp);
    const resolved = await resolveSender(tx, tenantId, whatsapp, "system:escalation", "alert");
    if (!resolved.ok) return { stop: "not_configured" as const, reason: resolved.reason };
    const claim = await claimSend(tx, { tenantId, requestId: request.id, prefix: `alert:${escalationId}:`, template: resolved.sender.template });
    if (claim.kind === "already_sent") return { stop: "sent" as const };
    if (claim.kind === "in_flight") return { stop: "wait" as const };
    if (claim.kind === "unknown") return { stop: "unknown" as const };
    return { sender: resolved.sender, sendId: claim.sendId };
  });

  if (prepared.stop) {
    if (prepared.stop === "wait") return { kind: "retry", error: "An alert is already being sent.", delaySeconds: 60 };
    await setAlert(prepared.stop);
    if (prepared.stop === "not_configured") {
      await withTenant(db, tenantId, (tx) => audit(tx, tenantId, "system:escalation", "alert.not_sent", "escalation", escalationId, { reason: prepared.reason ?? "" }));
      log("warn", "owner alert not sent", { tenantId, escalationId, reason: prepared.reason ?? "" });
    }
    return { kind: "done" };
  }

  const result = await deps.client.sendTemplate({
    phoneNumberId: prepared.sender.phoneNumberId,
    token: prepared.sender.token,
    to: ownerPhone!,
    template: prepared.sender.template,
    bodyParams: [ownerLabel, service, analysis.urgency, analysis.summary.slice(0, SUMMARY_CHARS), analysis.suggestedReply.slice(0, REPLY_CHARS)],
    buttonParams: [],
  });

  return withTenant(db, tenantId, async (tx): Promise<JobOutcome> => {
    if (result.kind === "sent") {
      await tx.update(messageSends).set({ status: "sent", providerMessageId: result.messageId, error: null, updatedAt: new Date() }).where(eq(messageSends.id, prepared.sendId));
      await tx.update(escalations).set({ ownerAlertStatus: "sent" }).where(eq(escalations.id, escalationId));
      return { kind: "done" };
    }
    if (result.kind === "unknown") {
      await tx.update(messageSends).set({ status: "unknown", error: result.message, updatedAt: new Date() }).where(eq(messageSends.id, prepared.sendId));
      await tx.update(escalations).set({ ownerAlertStatus: "unknown" }).where(eq(escalations.id, escalationId));
      await audit(tx, tenantId, "system:escalation", "alert.unknown", "escalation", escalationId, { reason: result.message });
      return { kind: "done" };
    }
    await tx.update(messageSends).set({ status: "failed", error: result.message, updatedAt: new Date() }).where(eq(messageSends.id, prepared.sendId));
    if (result.retryable && job.attempts < MAX_ATTEMPTS) return { kind: "retry", error: result.message };
    await tx.update(escalations).set({ ownerAlertStatus: "failed" }).where(eq(escalations.id, escalationId));
    return { kind: "dead", error: result.message };
  });
}
