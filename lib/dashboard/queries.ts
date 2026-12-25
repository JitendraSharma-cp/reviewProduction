import { sql, type SQL } from "drizzle-orm";
import { withTenant, type Db } from "@/lib/db/tenant";
import { replyJobKey, resolvedJobKey } from "@/lib/jobs/names";

/**
 * Read-only queries for both dashboards. Owner screens call the tenant ones (inside withTenant, so row-level security
 * applies even if a filter is forgotten). The admin ones run on the super admin connection across tenants.
 * Search text and filters are always bound parameters, never pasted into SQL.
 */

export const PAGE_SIZE = 25;
const offset = (page: number) => (Math.max(1, page) - 1) * PAGE_SIZE;
const like = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const join = (parts: SQL[]) => (parts.length ? sql.join(parts, sql` and `) : sql`true`);
const rowsOf = <T>(result: { rows: unknown[] }) => result.rows as T[];
const isId = (value?: string): value is string => Boolean(value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value));

export interface Page<T> {
  rows: T[];
  total: number;
  page: number;
}

// ---------------------------------------------------------------------------------------------------------------------
// A business's own view
// ---------------------------------------------------------------------------------------------------------------------

export interface Stats {
  total: number;
  /** Messages that went out, whatever happened next. */
  sent: number;
  /** Customers who opened the Google review page, and who opened the private form. */
  opened: number;
  openedPrivate: number;
  /** Private messages waiting to be marked resolved, those resolved, and all of them ever. */
  escalated: number;
  resolved: number;
  feedback: number;
  pending: number;
  ready: number;
  held: number;
  failed: number;
  last7: number;
  last30: number;
}

const WENT_OUT = sql`('sent', 'link_opened', 'escalated', 'resolved')`;

export async function ownerStats(db: Db, tenantId: string): Promise<Stats> {
  const result = await withTenant(db, tenantId, (tx) =>
    tx.execute(sql`
      select count(*)::int as total,
        count(*) filter (where status in ${WENT_OUT})::int as sent,
        (select count(distinct request_id)::int from link_events where tenant_id = ${tenantId} and kind = 'review') as opened,
        (select count(distinct request_id)::int from link_events where tenant_id = ${tenantId} and kind = 'private') as "openedPrivate",
        count(*) filter (where status = 'escalated')::int as escalated,
        count(*) filter (where status = 'resolved')::int as resolved,
        (select count(*)::int from escalations where tenant_id = ${tenantId}) as feedback,
        count(*) filter (where status = 'pending')::int as pending,
        count(*) filter (where status = 'ready')::int as ready,
        count(*) filter (where status = 'held')::int as held,
        count(*) filter (where status = 'failed')::int as failed,
        count(*) filter (where created_at > now() - interval '7 days')::int as last7,
        count(*) filter (where created_at > now() - interval '30 days')::int as last30
      from review_requests where tenant_id = ${tenantId}`)
  );
  return rowsOf<Stats>(result)[0];
}

export interface RequestRow {
  id: string;
  name: string;
  phone: string;
  service: string | null;
  status: string;
  runAt: Date;
  createdAt: Date;
  paidAt: Date | null;
  batchId: string | null;
  sendStatus: string | null;
  /** How often either page was opened. */
  opens: number;
  /** The first time each page was opened, if it was. */
  googleAt: Date | null;
  privateAt: Date | null;
}

export interface RequestFilter {
  page: number;
  status?: string;
  q?: string;
}

export const REQUEST_STATUSES = ["pending", "ready", "scheduled", "held", "sent", "link_opened", "escalated", "resolved", "failed", "cancelled"];

function requestWhere(tenantId: string, filter: RequestFilter): SQL {
  const parts: SQL[] = [sql`r.tenant_id = ${tenantId}`];
  if (filter.status && REQUEST_STATUSES.includes(filter.status)) parts.push(sql`r.status = ${filter.status}::request_status`);
  const q = filter.q?.trim().slice(0, 60);
  if (q) parts.push(sql`(c.name ilike ${like(q)} or c.phone like ${like(q.replace(/\D/g, "") || "no-digits")} or r.service_label ilike ${like(q)})`);
  return join(parts);
}

/** The customer's name, empty when none ever arrived and the business's stand-in ("there") was stored for the message. */
const NAME = sql`case when lower(btrim(c.name)) in ('there', lower(btrim(coalesce((select ts.default_customer_name from tenant_settings ts where ts.tenant_id = c.tenant_id), 'there')))) then '' else c.name end`;

const REQUEST_COLUMNS = sql`
  r.id, ${NAME} as name, c.phone, r.service_label as service, r.status, r.run_at as "runAt", r.created_at as "createdAt", r.paid_at as "paidAt", r.batch_id as "batchId",
  (select ms.status::text from message_sends ms where ms.request_id = r.id and ms.send_key like 'req:%' order by ms.created_at desc limit 1) as "sendStatus",
  (select count(*)::int from link_events le where le.request_id = r.id) as opens,
  (select min(le.opened_at) from link_events le where le.request_id = r.id and le.kind = 'review') as "googleAt",
  (select min(le.opened_at) from link_events le where le.request_id = r.id and le.kind = 'private') as "privateAt"`;

export async function listRequests(db: Db, tenantId: string, filter: RequestFilter, options: { limit?: number } = {}): Promise<Page<RequestRow>> {
  const where = requestWhere(tenantId, filter);
  const limit = options.limit ?? PAGE_SIZE;
  return withTenant(db, tenantId, async (tx) => {
    const total = rowsOf<{ n: number }>(await tx.execute(sql`select count(*)::int as n from review_requests r join customers c on c.id = r.customer_id where ${where}`))[0].n;
    const rows = rowsOf<RequestRow>(
      await tx.execute(sql`select ${REQUEST_COLUMNS} from review_requests r join customers c on c.id = r.customer_id where ${where} order by r.created_at desc limit ${limit} offset ${options.limit ? 0 : offset(filter.page)}`)
    );
    return { rows, total, page: filter.page };
  });
}

/** Imported lists still waiting: for "Start sending" (ready) or for payment (pending). */
export interface BatchRow {
  batchId: string;
  label: string | null;
  ready: number;
  pending: number;
  createdAt: Date;
}

export async function waitingBatches(db: Db, tenantId: string): Promise<BatchRow[]> {
  return withTenant(db, tenantId, async (tx) =>
    rowsOf<BatchRow>(
      await tx.execute(sql`
        select batch_id as "batchId", max(batch_label) as label,
          count(*) filter (where status = 'ready')::int as ready,
          count(*) filter (where status = 'pending')::int as pending,
          min(created_at) as "createdAt"
        from review_requests
        where tenant_id = ${tenantId} and batch_id is not null and status in ('ready', 'pending')
        group by batch_id order by min(created_at) desc limit 20`)
    )
  );
}

export interface MessageLine {
  kind: "request" | "alert" | "reply" | "followup";
  status: string;
  error: string | null;
  at: Date;
}

export interface RequestDetail extends RequestRow {
  linkToken: string;
  opened: Array<{ kind: string; at: Date }>;
  messages: MessageLine[];
  feedback: FeedbackRow | null;
}

/** Everything that happened to one request, for its own page. Null when it is not this business's. */
export async function requestDetail(db: Db, tenantId: string, requestId: string): Promise<RequestDetail | null> {
  if (!isId(requestId)) return null;
  return withTenant(db, tenantId, async (tx) => {
    const [request] = rowsOf<RequestRow & { linkToken: string }>(
      await tx.execute(sql`select ${REQUEST_COLUMNS}, r.link_token as "linkToken" from review_requests r join customers c on c.id = r.customer_id where r.tenant_id = ${tenantId} and r.id = ${requestId}`)
    );
    if (!request) return null;
    const opened = rowsOf<{ kind: string; at: Date }>(await tx.execute(sql`select kind, opened_at as at from link_events where tenant_id = ${tenantId} and request_id = ${requestId} order by opened_at limit 100`));
    const messages = rowsOf<MessageLine>(
      await tx.execute(sql`
        select case split_part(send_key, ':', 1) when 'req' then 'request' when 'alert' then 'alert' when 'reply' then 'reply' else 'followup' end as kind,
          status::text as status, error, created_at as at
        from message_sends where tenant_id = ${tenantId} and request_id = ${requestId} order by created_at`)
    );
    const [feedback] = rowsOf<FeedbackRow>(await tx.execute(sql`select ${FEEDBACK_COLUMNS} from ${FEEDBACK_FROM} where e.tenant_id = ${tenantId} and e.request_id = ${requestId} limit 1`));
    return { ...request, opened, messages, feedback: feedback ?? null };
  });
}

export interface FeedbackRow {
  id: string;
  requestId: string;
  createdAt: Date;
  name: string;
  phone: string;
  service: string | null;
  note: string | null;
  summary: string | null;
  urgency: string | null;
  reply: string | null;
  alertStatus: string | null;
  aiSource: string | null;
  resolvedAt: Date | null;
  /** The automatic apology that was sent, or why none was. */
  replyText: string | null;
  replyNote: string | null;
  replyStatus: string | null;
  /** The "resolved, please review us" message: its status, or why none was sent. */
  followupStatus: string | null;
  followupNote: string | null;
  /** True while that message is still waiting for the next tick. */
  replyQueued: boolean;
  followupQueued: boolean;
}

const lastStatus = (prefix: "reply" | "resolved") =>
  sql`(select ms.status::text from message_sends ms where ms.request_id = r.id and ms.send_key like ${`${prefix}:%`} order by ms.created_at desc limit 1)`;

const jobWaiting = (keyPrefix: string) =>
  sql`exists (select 1 from jobs j where j.tenant_id = e.tenant_id and j.key = ${keyPrefix}::text || e.id::text and j.status in ('pending', 'running'))`;

const FEEDBACK_COLUMNS = sql`
  e.id, e.request_id as "requestId", e.created_at as "createdAt", ${NAME} as name, c.phone, r.service_label as service, e.note, e.ai_summary as summary,
  e.urgency, e.suggested_reply as reply, e.owner_alert_status as "alertStatus", e.ai_source as "aiSource", e.resolved_at as "resolvedAt",
  e.reply_text as "replyText", e.reply_note as "replyNote", e.followup_note as "followupNote",
  ${lastStatus("reply")} as "replyStatus", ${lastStatus("resolved")} as "followupStatus",
  ${jobWaiting(replyJobKey(""))} as "replyQueued", ${jobWaiting(resolvedJobKey(""))} as "followupQueued"`;
const FEEDBACK_FROM = sql`escalations e join review_requests r on r.id = e.request_id join customers c on c.id = r.customer_id`;

export async function listFeedback(db: Db, tenantId: string, page: number, state?: "open" | "resolved"): Promise<Page<FeedbackRow>> {
  const where = join([
    sql`e.tenant_id = ${tenantId}`,
    ...(state === "open" ? [sql`e.resolved_at is null`] : state === "resolved" ? [sql`e.resolved_at is not null`] : []),
  ]);
  return withTenant(db, tenantId, async (tx) => {
    const total = rowsOf<{ n: number }>(await tx.execute(sql`select count(*)::int as n from escalations e where ${where}`))[0].n;
    const rows = rowsOf<FeedbackRow>(
      await tx.execute(sql`select ${FEEDBACK_COLUMNS} from ${FEEDBACK_FROM} where ${where} order by e.created_at desc limit ${PAGE_SIZE} offset ${offset(page)}`)
    );
    return { rows, total, page };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// The super admin's view across businesses (run on the admin connection)
// ---------------------------------------------------------------------------------------------------------------------

const mask = (phone: string) => (phone.length > 6 ? `${phone.slice(0, 2)}${"•".repeat(phone.length - 5)}${phone.slice(-3)}` : "•••");

export interface TenantRow {
  id: string;
  name: string;
  status: string;
  createdAt: Date;
  sendingEnabled: boolean | null;
  requests: number;
  held: number;
  failed: number;
  escalations: number;
}

export async function adminTenants(db: Db): Promise<TenantRow[]> {
  return rowsOf<TenantRow>(
    await db.execute(sql`
      select t.id, t.name, t.status, t.created_at as "createdAt", s.sending_enabled as "sendingEnabled",
        (select count(*)::int from review_requests r where r.tenant_id = t.id) as requests,
        (select count(*)::int from review_requests r where r.tenant_id = t.id and r.status = 'held') as held,
        (select count(*)::int from review_requests r where r.tenant_id = t.id and r.status = 'failed') as failed,
        (select count(*)::int from escalations e where e.tenant_id = t.id) as escalations
      from tenants t left join tenant_settings s on s.tenant_id = t.id order by t.created_at desc`)
  );
}

export interface HealthSummary {
  lastTick: Date | null;
  /** True when the tick has never run or last ran more than 10 minutes ago. */
  tickStale: boolean;
  dueJobs: number;
  deadJobs: number;
  unknownSends: number;
  heldRequests: number;
}

export async function adminHealth(db: Db): Promise<HealthSummary> {
  const result = rowsOf<{ last_tick: { at?: string } | null; due: number; dead: number; unknown: number; held: number }>(
    await db.execute(sql`
      select (select value from system_state where key = 'last_tick') as last_tick,
        (select count(*)::int from jobs where status = 'pending' and run_at < now() - interval '5 minutes') as due,
        (select count(*)::int from jobs where status = 'failed') as dead,
        (select count(*)::int from message_sends where status = 'unknown') as unknown,
        (select count(*)::int from review_requests where status = 'held') as held`)
  )[0];
  const lastTick = result.last_tick?.at ? new Date(result.last_tick.at) : null;
  return { lastTick, tickStale: !lastTick || Date.now() - lastTick.getTime() > 10 * 60_000, dueJobs: result.due, deadJobs: result.dead, unknownSends: result.unknown, heldRequests: result.held };
}

export interface EventRow {
  id: string;
  tenantId: string;
  tenant: string;
  source: string;
  externalId: string;
  status: string;
  error: string | null;
  receivedAt: Date;
}

export async function adminEvents(db: Db, page: number, tenantId?: string, status?: string): Promise<Page<EventRow>> {
  const where = join([
    ...(isId(tenantId) ? [sql`e.tenant_id = ${tenantId}`] : []),
    ...(status && ["received", "processed", "failed", "duplicate", "held", "ignored"].includes(status) ? [sql`e.status = ${status}::inbox_status`] : []),
  ]);
  const total = rowsOf<{ n: number }>(await db.execute(sql`select count(*)::int as n from inbox_events e where ${where}`))[0].n;
  const rows = rowsOf<EventRow>(
    await db.execute(sql`
      select e.id, e.tenant_id as "tenantId", t.name as tenant, s.name as source, e.external_id as "externalId", e.status, e.error, e.received_at as "receivedAt"
      from inbox_events e join tenants t on t.id = e.tenant_id join tenant_sources s on s.id = e.source_id
      where ${where} order by e.received_at desc limit ${PAGE_SIZE} offset ${offset(page)}`)
  );
  return { rows, total, page };
}

export interface MessageRow {
  id: string;
  tenant: string;
  phone: string;
  template: string | null;
  category: string | null;
  status: string;
  error: string | null;
  at: Date;
}

export async function adminMessages(db: Db, page: number, tenantId?: string, status?: string): Promise<Page<MessageRow>> {
  const where = join([
    ...(isId(tenantId) ? [sql`m.tenant_id = ${tenantId}`] : []),
    ...(status && ["queued", "sent", "delivered", "read", "failed", "unknown"].includes(status) ? [sql`m.status = ${status}::send_status`] : []),
  ]);
  const total = rowsOf<{ n: number }>(await db.execute(sql`select count(*)::int as n from message_sends m where ${where}`))[0].n;
  const rows = rowsOf<Omit<MessageRow, "phone"> & { rawPhone: string }>(
    await db.execute(sql`
      select m.id, t.name as tenant, c.phone as "rawPhone", m.template, m.template_category as category, m.status, m.error, m.created_at as at
      from message_sends m join tenants t on t.id = m.tenant_id join review_requests r on r.id = m.request_id join customers c on c.id = r.customer_id
      where ${where} order by m.created_at desc limit ${PAGE_SIZE} offset ${offset(page)}`)
  ).map(({ rawPhone, ...rest }) => ({ ...rest, phone: mask(rawPhone) }));
  return { rows, total, page };
}

export interface AdminFeedbackRow extends Omit<FeedbackRow, "phone" | "requestId" | "replyStatus" | "followupStatus" | "replyQueued" | "followupQueued"> {
  tenant: string;
  phone: string;
}

export async function adminFeedback(db: Db, page: number, tenantId?: string): Promise<Page<AdminFeedbackRow>> {
  const where = isId(tenantId) ? sql`e.tenant_id = ${tenantId}` : sql`true`;
  const total = rowsOf<{ n: number }>(await db.execute(sql`select count(*)::int as n from escalations e where ${where}`))[0].n;
  const rows = rowsOf<Omit<AdminFeedbackRow, "phone"> & { rawPhone: string }>(
    await db.execute(sql`
      select e.id, t.name as tenant, e.created_at as "createdAt", ${NAME} as name, c.phone as "rawPhone", r.service_label as service, e.note,
             e.ai_summary as summary, e.urgency, e.suggested_reply as reply, e.owner_alert_status as "alertStatus", e.ai_source as "aiSource",
             e.resolved_at as "resolvedAt", e.reply_text as "replyText", e.reply_note as "replyNote", e.followup_note as "followupNote"
      from escalations e join tenants t on t.id = e.tenant_id join review_requests r on r.id = e.request_id join customers c on c.id = r.customer_id
      where ${where} order by e.created_at desc limit ${PAGE_SIZE} offset ${offset(page)}`)
  ).map(({ rawPhone, ...rest }) => ({ ...rest, phone: mask(rawPhone) }));
  return { rows, total, page };
}

export interface JobRow {
  id: string;
  tenantId: string;
  tenant: string;
  type: string;
  status: string;
  attempts: number;
  error: string | null;
  runAt: Date;
}

/** Jobs that need a person: failed ones and ones overdue by more than five minutes. */
export async function adminProblemJobs(db: Db): Promise<JobRow[]> {
  return rowsOf<JobRow>(
    await db.execute(sql`
      select j.id, j.tenant_id as "tenantId", t.name as tenant, j.type, j.status, j.attempts, j.last_error as error, j.run_at as "runAt"
      from jobs j join tenants t on t.id = j.tenant_id
      where j.status = 'failed' or (j.status = 'pending' and j.run_at < now() - interval '5 minutes')
      order by j.run_at desc limit 100`)
  );
}

/** The latest jobs of one business, newest first, whatever their state. */
export async function adminTenantJobs(db: Db, tenantId: string): Promise<JobRow[]> {
  if (!isId(tenantId)) return [];
  return rowsOf<JobRow>(
    await db.execute(sql`
      select j.id, j.tenant_id as "tenantId", t.name as tenant, j.type, j.status, j.attempts, j.last_error as error, j.run_at as "runAt"
      from jobs j join tenants t on t.id = j.tenant_id
      where j.tenant_id = ${tenantId}
      order by j.run_at desc limit 50`)
  );
}

export interface AuditRow {
  id: string;
  tenant: string;
  actor: string;
  action: string;
  entity: string;
  entityId: string | null;
  after: unknown;
  at: Date;
}

export async function adminAudit(db: Db, page: number, tenantId?: string): Promise<Page<AuditRow>> {
  const where = isId(tenantId) ? sql`a.tenant_id = ${tenantId}` : sql`true`;
  const total = rowsOf<{ n: number }>(await db.execute(sql`select count(*)::int as n from audit_log a where ${where}`))[0].n;
  const rows = rowsOf<AuditRow>(
    await db.execute(sql`
      select a.id, t.name as tenant, a.actor, a.action, a.entity, a.entity_id as "entityId", a.after, a.at
      from audit_log a join tenants t on t.id = a.tenant_id where ${where} order by a.at desc limit ${PAGE_SIZE} offset ${offset(page)}`)
  );
  return { rows, total, page };
}
