import { createHash } from "node:crypto";
import { normalizePhone } from "./phone";

/**
 * Turns whatever a client's system sends into one internal shape. A source's `field_mapping` names the path
 * for each field; any field it leaves out is found by trying the common names below, so a sender that already
 * uses ordinary names needs no mapping at all.
 */

export type FieldName = "externalId" | "name" | "phone" | "service" | "event" | "timestamp";
export type FieldMapping = Partial<Record<FieldName, string>>;

const ALIASES: Record<FieldName, string[]> = {
  externalId: ["event_id", "eventId", "invoice_id", "invoiceId", "invoice_number", "invoiceNumber", "project_id", "projectId", "booking_id", "bookingId", "order_id", "orderId", "reference", "uuid", "id"],
  name: ["client_name", "clientName", "customer_name", "customerName", "client.name", "customer.name", "guest_name", "patient_name", "name"],
  phone: ["whatsapp_number", "whatsappNumber", "whatsapp", "client.whatsapp", "client.phone", "customer.phone", "customer.mobile", "phone", "mobile", "contact_number", "contactNumber"],
  service: ["project_name", "projectName", "service_name", "serviceName", "service", "project.name", "project", "title", "item"],
  event: ["event", "event_type", "eventType", "type", "status", "invoice_status", "invoiceStatus", "project_status", "projectStatus"],
  timestamp: ["timestamp", "occurred_at", "occurredAt", "created_at", "createdAt", "paid_at", "paidAt", "date"],
};

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj => typeof value === "object" && value !== null && !Array.isArray(value);

/** Reads "a.b.c" from an object. Numbers in the path index into arrays ("items.0.name"). */
export function getPath(root: unknown, path: string): unknown {
  let current: unknown = root;
  for (const key of path.split(".")) {
    if (Array.isArray(current)) current = /^\d+$/.test(key) ? current[Number(key)] : undefined;
    else if (isObj(current)) current = Object.hasOwn(current, key) ? current[key] : undefined;
    else return undefined;
  }
  return current;
}

const scalar = (value: unknown): string => {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
};

/** Strips control characters, collapses spaces and limits the length. Output is plain text, never markup. */
export function cleanText(value: string, max: number): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

// Senders often wrap the record: { data: {...} }, { payload: {...} }.
const wrappers = (payload: unknown): Obj[] => {
  const top: Obj = isObj(payload) ? payload : {};
  return [top, top.data, top.payload, top.body, top.object].filter(isObj);
};

function pick(roots: Obj[], mapped: string | undefined, field: FieldName): string {
  const paths = mapped ? [mapped] : ALIASES[field];
  for (const root of roots) for (const path of paths) {
    const found = scalar(getPath(root, path));
    if (found) return found;
  }
  return "";
}

export interface ExtractedFields {
  /** The sender's id for the event. Falls back to a hash of the body when the sender gives none. */
  externalId: string;
  /** False when the sender gave no id of its own. Such events cannot be told apart from repeats by id. */
  idGiven: boolean;
  name: string;
  /** WhatsApp format, or "" when missing or unreadable. */
  phone: string;
  phoneGiven: boolean;
  service: string;
  /** Every event/status label found, used by the trigger rule. */
  eventLabels: string[];
  timestamp: string;
}

export function extractFields(payload: unknown, mapping: FieldMapping, defaultCountry: string, rawBody: string): ExtractedFields {
  const roots = wrappers(payload);
  const rawPhone = pick(roots, mapping.phone, "phone");
  const eventLabels: string[] = [];
  const eventPaths = mapping.event ? [mapping.event] : ALIASES.event;
  for (const root of roots) for (const path of eventPaths) {
    const label = scalar(getPath(root, path));
    if (label) eventLabels.push(label.slice(0, 80));
  }
  const id = cleanText(pick(roots, mapping.externalId, "externalId"), 120);
  return {
    externalId: id || `hash:${createHash("sha256").update(rawBody).digest("hex").slice(0, 32)}`,
    idGiven: id !== "",
    name: cleanText(pick(roots, mapping.name, "name"), 80),
    phone: normalizePhone(rawPhone, defaultCountry),
    phoneGiven: rawPhone !== "",
    service: cleanText(pick(roots, mapping.service, "service"), 80),
    eventLabels,
    timestamp: pick(roots, mapping.timestamp, "timestamp").slice(0, 40),
  };
}

/** The values found at one path, looking inside the usual wrappers. Used when a trigger rule names its own field. */
export function labelsAt(payload: unknown, path: string): string[] {
  return wrappers(payload)
    .map((root) => scalar(getPath(root, path)).slice(0, 80))
    .filter(Boolean);
}
