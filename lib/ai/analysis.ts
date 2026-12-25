import { z } from "zod";

/**
 * What the owner gets to see about a piece of private feedback: a one-line summary, how urgent it looks, and a polite first
 * reply to adapt. The AI behind this is replaceable (see gemini.ts) and optional: when it is missing or fails, a plain
 * rule-based version is used, so feedback is never lost and the owner is still alerted.
 */

export type Urgency = "low" | "medium" | "high";

export interface FeedbackInput {
  /** What to call the customer. When `nameGiven` is false this is only a stand-in ("there"), not their real name. */
  customerName: string;
  /** False when the sender gave no name and the business's stand-in was used. Defaults to true. */
  nameGiven?: boolean;
  /** What the customer used: a service, or the business name. */
  service: string;
  note: string;
}

export interface Analysis {
  summary: string;
  urgency: Urgency;
  suggestedReply: string;
  source: "ai" | "rule-based";
  /** The model name, or "rule-based". */
  model: string;
  /** Which AI service answered. Not set for the rule-based version. */
  provider?: string;
  /** Plain-language reason, when the rule-based version was used because the AI was unavailable. */
  fallbackReason?: string;
}

export interface Analyzer {
  analyze(input: FeedbackInput): Promise<Analysis>;
}

/** What a model must return. Anything else is rejected and the fallback is used. */
export const modelOutputSchema = z.object({
  summary: z.string().trim().min(1).max(400),
  urgency: z.preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.enum(["low", "medium", "high"])),
  suggested_reply: z.string().trim().min(1).max(800),
});

/** Control characters out, whitespace collapsed, length capped. */
export function cleanNote(input: unknown, max = 500): string {
  if (typeof input !== "string") return "";
  return input
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/**
 * Removes what an AI service does not need to see: phone numbers and email addresses typed into the note. The customer's
 * name stays, because a useful reply addresses them.
 */
export function redactForAi(note: string): string {
  return note.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[email]").replace(/\+?\d[\d\s().-]{6,}\d/g, "[number]");
}

const URGENT = /\b(urgent|asap|immediately|unsafe|not working|broken|legal|refund|cancel|rude|insult|sick|ill|allergic|allergy|poison|injur|harass|overcharg|cheat|fraud)\w*/i;

/** The version that always works. */
export function ruleBasedAnalysis(input: FeedbackInput, fallbackReason?: string): Analysis {
  const urgency: Urgency = URGENT.test(input.note) ? "high" : input.note.length >= 150 ? "medium" : "low";
  const named = input.nameGiven !== false;
  const gist = input.note.length > 200 ? `${input.note.slice(0, 197)}...` : input.note;
  return {
    summary: `${named ? input.customerName : "A customer"} wrote privately about ${input.service}: "${gist}"`.slice(0, 400),
    urgency,
    suggestedReply: `${named ? `Hi ${input.customerName},` : "Hello,"} thank you for telling us. We are sorry your visit was not what it should have been. Someone from our team will contact you shortly to understand what happened and make it right.`,
    source: "rule-based",
    model: "rule-based",
    fallbackReason,
  };
}
