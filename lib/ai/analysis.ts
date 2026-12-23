import { z } from "zod";

/**
 * What the owner gets to see about a piece of private feedback: a one-line summary, how urgent it looks, and a polite first
 * reply to adapt. The AI behind this is replaceable (see gemini.ts) and optional: when it is missing or fails, a plain
 * rule-based version is used, so feedback is never lost and the owner is still alerted.
 */

export type Urgency = "low" | "medium" | "high";

export interface FeedbackInput {
  customerName: string;
  /** What the customer used: a service, or the business name. */
  service: string;
  chips: string[];
  note: string;
}

export interface Analysis {
  summary: string;
  urgency: Urgency;
  suggestedReply: string;
  source: "gemini" | "rule-based";
  /** The model name, or "rule-based". */
  model: string;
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

/** The topics a customer can tick. A business can later have its own list; these suit most service businesses. */
export const DEFAULT_CHIPS = ["Waiting time or delay", "Staff or communication", "Quality of service or food", "Price or billing", "Cleanliness or ambience", "Something else"] as const;

/** Keeps only topics from the list, once each. Anything else a client sends is dropped. */
export function cleanChips(input: unknown, allowed: readonly string[] = DEFAULT_CHIPS): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  for (const chip of input) if (typeof chip === "string" && allowed.includes(chip) && !out.includes(chip)) out.push(chip);
  return out;
}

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

const WEIGHTS: Record<string, number> = {
  "Quality of service or food": 2,
  "Staff or communication": 2,
  "Waiting time or delay": 1,
  "Price or billing": 1,
  "Cleanliness or ambience": 1,
  "Something else": 1,
};
const URGENT = /\b(urgent|asap|immediately|unsafe|not working|broken|legal|refund|cancel|rude|insult|sick|ill|allergic|allergy|poison|injur|harass|overcharg|cheat|fraud)\w*/i;

/** The version that always works. */
export function ruleBasedAnalysis(input: FeedbackInput, fallbackReason?: string): Analysis {
  const score = input.chips.reduce((n, chip) => n + (WEIGHTS[chip] ?? 1), 0);
  const urgency: Urgency = score >= 4 || URGENT.test(input.note) ? "high" : score >= 2 ? "medium" : "low";
  const topics = input.chips.length ? input.chips.join(", ").toLowerCase() : "an unspecified concern";
  return {
    summary: `${input.customerName} raised a private concern about ${topics} (${input.service}).${input.note ? " A note was included." : ""}`.slice(0, 400),
    urgency,
    suggestedReply: `Hi ${input.customerName}, thank you for telling us. We are sorry your visit was not what it should have been. Someone from our team will contact you shortly to understand what happened and make it right.`,
    source: "rule-based",
    model: "rule-based",
    fallbackReason,
  };
}
