import { sql } from "drizzle-orm";
import {
  bigint,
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
import type { AiQuickCache, FormConfig } from "../form";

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
// "pending": entered, waiting for the customer to pay. "ready": imported, waiting for someone to press Start sending.
// "resolved": private feedback the business has marked as fixed.
export const requestStatus = pgEnum("request_status", ["scheduled", "sent", "link_opened", "escalated", "held", "failed", "cancelled", "pending", "ready", "resolved"]);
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
  sendDelaySeconds: integer("send_delay_seconds").notNull().default(10),
  // Who collects the customer's consent: "client_collects" until the product collects it itself.
  consentMode: text("consent_mode").notNull().default("client_collects"),
  ownerAlertPhone: text("owner_alert_phone"),
  // Nothing is sent for a tenant until this is turned on.
  sendingEnabled: boolean("sending_enabled").notNull().default(false),
  // The country assumed for a phone number typed or sent without a country code. A two-letter code, India unless the business picks another.
  defaultCountry: text("default_country").notNull().default("IN"),
  messageWording: jsonb("message_wording").$type<Record<string, string>>(),
  // What to call a customer, and what to call the service, when the sender does not give one.
  defaultCustomerName: text("default_customer_name").notNull().default("there"),
  defaultServiceLabel: text("default_service_label"),
  // AI summaries of private feedback: on or off for this business, and an optional key of its own. With no key of its own a
  // business uses the platform's key. The key is encrypted like the WhatsApp token and never read back to a screen.
  aiEnabled: boolean("ai_enabled").notNull().default(true),
  aiProvider: text("ai_provider"),
  aiKeyEnc: text("ai_key_enc"),
  aiKeyVersion: integer("ai_key_version").notNull().default(1),
  aiModel: text("ai_model"),
  aiFallbackModel: text("ai_fallback_model"),
  // What kind of business this is. Picks the starting services, quick messages and wording.
  businessType: text("business_type").notNull().default("other"),
  // The services staff pick from when they add a customer.
  services: jsonb("services").$type<string[]>().notNull().default([]),
  // The business's own wording and look for the private feedback form. Anything left out uses the default.
  formConfig: jsonb("form_config").$type<FormConfig>().notNull().default({}),
  // Quick messages written by the AI when the business has not set its own, kept so it is not asked every time.
  aiQuick: jsonb("ai_quick").$type<AiQuickCache>(),
  // Send a short apology to a customer who writes in privately.
  autoReply: boolean("auto_reply").notNull().default(true),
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
  // The automatic apology after private feedback, and the "it is fixed, please review us" message.
  replyTemplate: text("reply_template"),
  resolvedTemplate: text("resolved_template"),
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
    // Set for customers that came in together from one imported file, so they can be started together.
    batchId: text("batch_id"),
    batchLabel: text("batch_label"),
    // When a waiting customer was marked as paid.
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("review_requests_tenant_id_id_key").on(t.tenantId, t.id),
    // One request per inbound event, so processing an event twice (a retry, a replay) cannot ask twice.
    uniqueIndex("review_requests_event_key").on(t.tenantId, t.inboxEventId),
    index("review_requests_tenant_status_idx").on(t.tenantId, t.status),
    index("review_requests_tenant_batch_idx").on(t.tenantId, t.batchId),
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

/** Visits to the two buttons in the message: "review" (Google) and "private" (the feedback form). */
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
    note: text("note"),
    aiSummary: text("ai_summary"),
    urgency: text("urgency"),
    suggestedReply: text("suggested_reply"),
    aiSource: text("ai_source"),
    ownerAlertStatus: text("owner_alert_status"),
    // The apology sent to the customer, or why none went out.
    replyText: text("reply_text"),
    replyNote: text("reply_note"),
    // Set when the business marks the problem fixed, and why the follow-up did not go out if it did not.
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: text("resolved_by"),
    followupNote: text("followup_note"),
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

// ---------------------------------------------------------------------------------------------------------------------
// Login (phase 7). The first five tables are Better Auth's, with its field names. They hold people, not business data,
// so they have no tenant_id and no row-level security; the application role may read and write them. Who may see which
// tenant is decided by "memberships" and checked in server code on every request.
// ---------------------------------------------------------------------------------------------------------------------

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  twoFactorEnabled: boolean("two_factor_enabled").default(false),
});

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [index("sessions_user_idx").on(t.userId)]
);

export const accounts = pgTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("accounts_user_idx").on(t.userId)]
);

export const verifications = pgTable(
  "verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("verifications_identifier_idx").on(t.identifier)]
);

export const twoFactors = pgTable(
  "two_factors",
  {
    id: text("id").primaryKey(),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    verified: boolean("verified").default(true),
    failedVerificationCount: integer("failed_verification_count").default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
  },
  (t) => [index("two_factors_user_idx").on(t.userId)]
);

/** Better Auth's own login rate limit, kept in Postgres. */
export const authRateLimits = pgTable("auth_rate_limits", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

export const memberRole = pgEnum("member_role", ["super_admin", "owner", "staff"]);

/**
 * Who belongs to which business, and as what. A super admin has no tenant. One membership per user in this version.
 * Read before the tenant is known through memberships_for_user(); the policy below only lets a tenant see its own.
 */
export const memberships = pgTable(
  "memberships",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: "cascade" }),
    tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }),
    role: memberRole("role").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [check("memberships_super_admin_has_no_tenant", sql`(${t.role} = 'super_admin') = (${t.tenantId} is null)`), index("memberships_tenant_idx").on(t.tenantId)]
);

/**
 * One-time links that let a person set a password: an invite (creates the account) or a reset (existing account). Only
 * the SHA-256 of the token is stored. Used through peek_invite() and consume_invite(); the person is not signed in yet.
 */
export const invites = pgTable(
  "invites",
  {
    id: id(),
    kind: text("kind").notNull(),
    tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: memberRole("role").notNull(),
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [check("invites_kind", sql`${t.kind} in ('invite', 'reset')`), index("invites_tenant_idx").on(t.tenantId)]
);
