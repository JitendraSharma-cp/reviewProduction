import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// Every business table carries tenant_id. The migration "security" turns on forced
// row-level security for all of them, so the database, not only the application,
// keeps one client's rows from another. See plan/03-data-model.md.
//
// Parent tables expose unique (tenant_id, id) so that children can point at them with a
// composite foreign key: a row can then never reference another tenant's parent.

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

export const tenantStatus = pgEnum("tenant_status", ["active", "paused"]);
export const senderMode = pgEnum("sender_mode", ["own", "shared", "disabled"]);
export const sourceType = pgEnum("source_type", ["webhook", "sheet", "csv", "quick_add", "qr_form", "poll"]);
export const inboxStatus = pgEnum("inbox_status", ["received", "processed", "failed", "duplicate", "held", "ignored"]);
export const requestStatus = pgEnum("request_status", ["scheduled", "sent", "link_opened", "escalated", "held", "failed", "cancelled"]);
export const jobStatus = pgEnum("job_status", ["pending", "running", "done", "failed"]);
export const sendStatus = pgEnum("send_status", ["queued", "sent", "delivered", "read", "failed", "unknown"]);

/** One row per client business. */
export const tenants = pgTable("tenants", {
  id: id(),
  name: text("name").notNull(),
  status: tenantStatus("status").notNull().default("active"),
  createdAt: createdAt(),
});

const tenantId = () =>
  uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" });

export const tenantSettings = pgTable("tenant_settings", {
  tenantId: uuid("tenant_id")
    .primaryKey()
    .references(() => tenants.id, { onDelete: "cascade" }),
  googlePlaceId: text("google_place_id"),
  sendDelayMinutes: integer("send_delay_minutes").notNull().default(120),
  language: text("language").notNull().default("en"),
  // Who collects the customer's consent: "client_collects" until the product collects it itself.
  consentMode: text("consent_mode").notNull().default("client_collects"),
  ownerAlertPhone: text("owner_alert_phone"),
  // Nothing is sent for a tenant until this is turned on.
  sendingEnabled: boolean("sending_enabled").notNull().default(false),
  // The public QR/link form asks one number at most once in this many hours (0 turns the limit off).
  qrCooldownHours: integer("qr_cooldown_hours").notNull().default(24),
  messageWording: jsonb("message_wording").$type<Record<string, string>>(),
  updatedAt: updatedAt(),
});

export const tenantWhatsapp = pgTable("tenant_whatsapp", {
  tenantId: uuid("tenant_id")
    .primaryKey()
    .references(() => tenants.id, { onDelete: "cascade" }),
  phoneNumberId: text("phone_number_id"),
  // Encrypted with AES-256-GCM before it reaches this column. Never stored or logged in plain text.
  accessTokenEnc: text("access_token_enc"),
  keyVersion: integer("key_version").notNull().default(1),
  clientTemplate: text("client_template"),
  alertTemplate: text("alert_template"),
  // The category Meta last reported for the template, so a change is noticed.
  templateCategory: text("template_category"),
  senderMode: senderMode("sender_mode").notNull().default("disabled"),
  updatedAt: updatedAt(),
});

/** One row per way data comes in. */
export const tenantSources = pgTable(
  "tenant_sources",
  {
    id: id(),
    tenantId: tenantId(),
    type: sourceType("type").notNull(),
    name: text("name").notNull(),
    // Appears in the webhook URL, so it is random and unguessable. Looked up through resolve_source().
    publicKey: text("public_key").notNull().unique(),
    // A hash of the shared secret, never the secret itself.
    secretHash: text("secret_hash"),
    fieldMapping: jsonb("field_mapping").$type<Record<string, string>>().notNull().default({}),
    triggerRule: jsonb("trigger_rule").$type<Record<string, unknown>>().notNull().default({}),
    defaultCountry: text("default_country").notNull().default("IN"),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [unique("tenant_sources_tenant_id_id_key").on(t.tenantId, t.id), check("tenant_sources_public_key_len", sql`length(${t.publicKey}) >= 22`)]
);

/** Every inbound event, raw, so a bug can be fixed and the event replayed. */
export const inboxEvents = pgTable(
  "inbox_events",
  {
    id: id(),
    tenantId: tenantId(),
    sourceId: uuid("source_id").notNull(),
    // The sender's own id for the event (invoice number, row id), used to drop duplicates.
    externalId: text("external_id").notNull(),
    rawPayload: jsonb("raw_payload").notNull(),
    status: inboxStatus("status").notNull().default("received"),
    error: text("error"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (t) => [
    unique("inbox_events_dedupe_key").on(t.tenantId, t.sourceId, t.externalId),
    unique("inbox_events_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({ columns: [t.tenantId, t.sourceId], foreignColumns: [tenantSources.tenantId, tenantSources.id], name: "inbox_events_source_fk" }),
  ]
);

/** People who receive the message. The phone is digits with the country code. */
export const customers = pgTable(
  "customers",
  {
    id: id(),
    tenantId: tenantId(),
    name: text("name").notNull(),
    phone: text("phone").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("customers_tenant_phone_key").on(t.tenantId, t.phone),
    unique("customers_tenant_id_id_key").on(t.tenantId, t.id),
    check("customers_phone_digits", sql`${t.phone} ~ '^[0-9]{8,15}$'`),
  ]
);

/** One request per completed service. */
export const reviewRequests = pgTable(
  "review_requests",
  {
    id: id(),
    tenantId: tenantId(),
    customerId: uuid("customer_id").notNull(),
    inboxEventId: uuid("inbox_event_id"),
    serviceLabel: text("service_label"),
    status: requestStatus("status").notNull().default("scheduled"),
    runAt: timestamp("run_at", { withTimezone: true }).notNull(),
    // 128 bits of randomness, generated by the application. Looked up through resolve_link().
    linkToken: text("link_token").notNull().unique(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("review_requests_tenant_id_id_key").on(t.tenantId, t.id),
    // One request per inbound event, so processing an event twice (a retry, a replay) cannot ask twice.
    uniqueIndex("review_requests_event_key").on(t.tenantId, t.inboxEventId),
    index("review_requests_tenant_status_idx").on(t.tenantId, t.status),
    check("review_requests_link_token_len", sql`length(${t.linkToken}) >= 22`),
    foreignKey({ columns: [t.tenantId, t.customerId], foreignColumns: [customers.tenantId, customers.id], name: "review_requests_customer_fk" }),
    foreignKey({ columns: [t.tenantId, t.inboxEventId], foreignColumns: [inboxEvents.tenantId, inboxEvents.id], name: "review_requests_event_fk" }),
  ]
);

/** The free-stage job table, claimed by the tick endpoint. */
export const jobs = pgTable(
  "jobs",
  {
    id: id(),
    tenantId: tenantId(),
    key: text("key").notNull(),
    type: text("type").notNull(),
    payload: jsonb("payload").notNull().default({}),
    runAt: timestamp("run_at", { withTimezone: true }).notNull(),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    attempts: integer("attempts").notNull().default(0),
    status: jobStatus("status").notNull().default("pending"),
    lastError: text("last_error"),
    createdAt: createdAt(),
  },
  (t) => [unique("jobs_tenant_key_key").on(t.tenantId, t.key), index("jobs_due_idx").on(t.status, t.runAt)]
);

/** Every WhatsApp send. The unique send_key is written before the call, so a retry never sends twice. */
export const messageSends = pgTable(
  "message_sends",
  {
    id: id(),
    tenantId: tenantId(),
    requestId: uuid("request_id").notNull(),
    sendKey: text("send_key").notNull(),
    template: text("template"),
    templateCategory: text("template_category"),
    providerMessageId: text("provider_message_id"),
    status: sendStatus("status").notNull().default("queued"),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("message_sends_tenant_key_key").on(t.tenantId, t.sendKey),
    index("message_sends_provider_idx").on(t.providerMessageId),
    foreignKey({ columns: [t.tenantId, t.requestId], foreignColumns: [reviewRequests.tenantId, reviewRequests.id], name: "message_sends_request_fk" }),
  ]
);

/** Taps on the review button. */
export const linkEvents = pgTable(
  "link_events",
  {
    id: id(),
    tenantId: tenantId(),
    requestId: uuid("request_id").notNull(),
    kind: text("kind").notNull().default("review"),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("link_events_request_idx").on(t.tenantId, t.requestId),
    foreignKey({ columns: [t.tenantId, t.requestId], foreignColumns: [reviewRequests.tenantId, reviewRequests.id], name: "link_events_request_fk" }),
  ]
);

/** Private feedback. */
export const escalations = pgTable(
  "escalations",
  {
    id: id(),
    tenantId: tenantId(),
    requestId: uuid("request_id").notNull(),
    chips: text("chips").array().notNull().default(sql`'{}'::text[]`),
    note: text("note"),
    aiSummary: text("ai_summary"),
    urgency: text("urgency"),
    suggestedReply: text("suggested_reply"),
    aiSource: text("ai_source"),
    ownerAlertStatus: text("owner_alert_status"),
    createdAt: createdAt(),
  },
  (t) => [
    index("escalations_request_idx").on(t.tenantId, t.requestId),
    foreignKey({ columns: [t.tenantId, t.requestId], foreignColumns: [reviewRequests.tenantId, reviewRequests.id], name: "escalations_request_fk" }),
  ]
);

/** The STOP list. Checked before every send. */
export const suppressions = pgTable(
  "suppressions",
  {
    id: id(),
    tenantId: tenantId(),
    phone: text("phone").notNull(),
    reason: text("reason").notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique("suppressions_tenant_phone_key").on(t.tenantId, t.phone), check("suppressions_phone_digits", sql`${t.phone} ~ '^[0-9]{8,15}$'`)]
);

/** Who changed what. The application role can add rows but never change or delete them. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    tenantId: tenantId(),
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    entity: text("entity").notNull(),
    entityId: text("entity_id"),
    // Secrets are redacted before they reach these columns.
    before: jsonb("before"),
    after: jsonb("after"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("audit_log_tenant_at_idx").on(t.tenantId, t.at)]
);

/** Who or what decrypted which tenant's secret. Append-only, like audit_log. */
export const secretAccessLog = pgTable(
  "secret_access_log",
  {
    id: id(),
    tenantId: tenantId(),
    field: text("field").notNull(),
    actor: text("actor").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("secret_access_log_tenant_at_idx").on(t.tenantId, t.at)]
);

/**
 * Fixed-window counters for rate limits, kept in Postgres because the free hosting has no Redis. Holds only
 * hashed keys and counts, no business data, so it has no tenant_id and no row-level security.
 */
export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] }), index("rate_limits_window_idx").on(t.windowStart)]
);

/**
 * A few platform-wide facts, such as when the job tick last ran. Not business data, so no tenant_id and no
 * row-level security.
 */
export const systemState = pgTable("system_state", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: updatedAt(),
});
