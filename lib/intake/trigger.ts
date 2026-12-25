/**
 * Decides whether an event should start a review request. A source's `trigger_rule` is one of:
 *   {}                                  paid, delivered, completed and similar labels count ("unpaid", "pending",
 *                                       "cancelled" and the like do not); with no label at all, every event counts
 *   { "acceptAll": true }               every event counts
 *   { "anyOf": ["invoice.paid"] }       the event label must equal one of these (any case)
 *   { "path": "data.status", "anyOf": ["Paid"] }   look at a specific field instead of the usual ones
 */
export interface TriggerRule {
  acceptAll?: boolean;
  anyOf?: string[];
  path?: string;
}

const DONE = /paid|deliver|complet|done|success|settled|closed|payment[\s._-]*received|^received$/i;
// "unpaid", "not paid", "partially paid", "incomplete"..., and anything pending, due, failed, cancelled or refunded.
const NOT_DONE = /(un|in)(paid|complete|deliver|done|success|settled)|(non|not|partial(ly)?)[\s._-]*(paid|complete|deliver|done|success|settled|received)|pending|overdue|\bdue\b|fail|cancel|refund|void|reject|declin/i;

/** True for a label that means the customer has paid or the job is done. */
export const isPaidLabel = (label: string): boolean => DONE.test(label.trim()) && !NOT_DONE.test(label);

/** A label that says it is finished, and none that says it is not. */
const finished = (labels: string[]) => labels.some(isPaidLabel) && !labels.some((label) => NOT_DONE.test(label));

export function parseTriggerRule(value: unknown): TriggerRule {
  const rule: TriggerRule = {};
  if (typeof value !== "object" || value === null) return rule;
  const raw = value as Record<string, unknown>;
  if (raw.acceptAll === true) rule.acceptAll = true;
  if (Array.isArray(raw.anyOf)) rule.anyOf = raw.anyOf.filter((v): v is string => typeof v === "string");
  if (typeof raw.path === "string" && raw.path) rule.path = raw.path;
  return rule;
}

/** `labels` are the event/status values found in the payload (already read from `rule.path` when it is set). */
export function triggerMatches(rule: TriggerRule, labels: string[]): boolean {
  if (rule.acceptAll) return true;
  if (rule.anyOf && rule.anyOf.length > 0) {
    const wanted = new Set(rule.anyOf.map((v) => v.trim().toLowerCase()));
    return labels.some((label) => wanted.has(label.trim().toLowerCase()));
  }
  if (rule.path) return finished(labels);
  return labels.length === 0 || finished(labels);
}
