import { extractFields, labelsAt, type FieldMapping } from "./fields";
import { parseTriggerRule, triggerMatches } from "./trigger";

/**
 * "What would happen if the PMS or CRM sent this?" A super admin pastes a sample payload, and this says what was read from
 * it and whether it would start a request, using the same functions the real intake uses. Nothing is stored or sent.
 */

export interface PreviewInput {
  payload: unknown;
  mapping: FieldMapping;
  trigger: unknown;
  defaultCountry: string;
  standInName: string;
  defaultService: string | null;
  businessName: string;
}

export interface Preview {
  verdict: "accepted" | "ignored" | "rejected";
  reason: string;
  rows: Array<{ label: string; value: string }>;
  /** Every plain value in the payload with its path, so a field that was not found can be mapped. */
  paths: Array<{ path: string; value: string }>;
}

const MAX_PATHS = 60;

export function flatten(value: unknown, prefix = "", depth = 0, out: Array<{ path: string; value: string }> = []): Array<{ path: string; value: string }> {
  if (out.length >= MAX_PATHS || depth > 5) return out;
  if (Array.isArray(value)) {
    value.slice(0, 5).forEach((item, index) => flatten(item, prefix ? `${prefix}.${index}` : String(index), depth + 1, out));
  } else if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) flatten(item, prefix ? `${prefix}.${key}` : key, depth + 1, out);
  } else if (prefix && value !== null && value !== undefined) {
    out.push({ path: prefix, value: String(value).slice(0, 60) });
  }
  return out;
}

export function previewPayload(input: PreviewInput): Preview {
  const rawBody = JSON.stringify(input.payload);
  const fields = extractFields(input.payload, input.mapping, input.defaultCountry, rawBody);
  const rule = parseTriggerRule(input.trigger);
  const labels = rule.path ? labelsAt(input.payload, rule.path) : fields.eventLabels;
  const wanted = triggerMatches(rule, labels);

  const rows = [
    { label: "Status or event found", value: labels.length ? labels.join(", ") : "(none given)" },
    { label: "Starts a request?", value: wanted ? "Yes" : "No: this is not a status that asks for a review" },
    { label: "WhatsApp number", value: fields.phone ? `${fields.phone} (read correctly)` : fields.phoneGiven ? "Found, but it is not a usable phone number" : "Not found" },
    { label: "Customer name", value: fields.name || `(none given) so "${input.standInName}" is used` },
    { label: "Service", value: fields.service || `(none given) so "${input.defaultService || input.businessName}" is used` },
    { label: "Event ID", value: fields.idGiven ? fields.externalId : "(none given) so every call is treated as a new request" },
  ];
  const paths = flatten(input.payload);

  if (!wanted) return { verdict: "ignored", reason: "Ignored: the status is not one that asks for a review. Change the trigger rule if it should.", rows, paths };
  if (!fields.phone) return { verdict: "rejected", reason: fields.phoneGiven ? "Rejected (422): the number could not be read as a phone number." : "Rejected (422): no WhatsApp number was found. Map the right field in the field mapping.", rows, paths };
  return { verdict: "accepted", reason: "Accepted: this would start a review request.", rows, paths };
}
