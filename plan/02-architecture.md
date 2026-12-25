# 02. Architecture

## Principles

1. **Host-neutral code.** Plain Next.js, plain Node, plain Postgres. Nothing depends on one vendor.
2. **One internal event.** Every connector produces the same event, so everything after intake is identical for all tenants.
3. **Save first, process later.** A webhook is verified, stored raw, answered with 200, and processed afterwards.
4. **Never send twice.** Every send writes a `message_sends` row with a unique key **before** calling WhatsApp.
5. **Tenant isolation in the database**, not just in application code.

## Stack (the same at every stage)

| Layer | Choice |
|---|---|
| Language | TypeScript |
| App | Next.js (dashboards, public `/r` and `/p` pages, thin webhook routes), Tailwind, Zod |
| Database | PostgreSQL, shared schema, `tenant_id` on every business table, **forced row-level security** |
| ORM | Drizzle (supports RLS policies; migrations as files in git) |
| Login | Better Auth (self-hosted, our own tables): roles, invites, TOTP 2FA |
| Secrets | AES-256-GCM, a data key per tenant, a master key in the host's secret store, a `key_version` column, an access-audit table |
| WhatsApp | Meta Cloud API, per-tenant config in the database |
| AI | Any of nine services (Gemini, Claude, ChatGPT, Grok, Groq, Perplexity, Mistral, DeepSeek, OpenRouter), **private feedback only**, behind a small interface |
| Errors and logs | Sentry, JSON logs carrying `tenant_id`, `request_id`, `job_id` |

## Request flow

```
Client system / Sheet script / CSV upload / quick-add
        |
        v
  Intake (verify secret or session) -> save raw event in inbox_events (unique per tenant+source+event id) -> 200
        |
        v
  Process: map fields -> upsert customer -> check suppressions -> create review_request
        |
        v
  JobQueue: schedule "send at <time + tenant delay>"
        |
        v
  Send job: write message_sends (unique key) -> call WhatsApp -> store provider id
        |
        v
  WhatsApp status webhook: sent / delivered / read / failed (keep the furthest-along status)
        |
  Customer taps:
    "Write a Google review" -> /r/<token> -> log link_event -> Google review page
    "Tell us privately"     -> /p/<token> -> form -> AI summary -> owner WhatsApp alert -> escalation row
```

## The job engine

Business code only sees this interface:

```ts
interface JobQueue {
  schedule(job: { key: string; tenantId: string; runAt: Date; type: string; payload: unknown }): Promise<void>;
  cancel(key: string): Promise<void>;
}
```

| Stage | Implementation | Why |
|---|---|---|
| **0 (free pilot)** | A `jobs` table plus `POST /api/jobs/tick` | Free hosts cannot run an always-on process |
| **1+ (real clients)** | **pg-boss** (jobs live in the same Postgres) with one small always-on worker | Retries with backoff, dead-letter handling, no extra datastore |
| **Much later** | Inngest, Temporal or Hatchet, only if flows become multi-step | Not needed for "wait, then send" |

### Stage 0 tick endpoint rules

- Protected by a secret header.
- Claims due jobs with `SELECT ... FOR UPDATE SKIP LOCKED`, so two overlapping ticks never take the same job.
- Each claimed job gets a **lease** (for example 2 minutes). If it is not finished, it becomes available again.
- Handles a **fixed small batch** and stops before the serverless time limit. cron-job.org closes the connection after **30 seconds**, reads at most **64 KB** of the response, and keeps only the last 50 executions per job (verified on its FAQ, 2026-12-22). Keep ticks well under 30 seconds and return a tiny response such as `{"ok":true}`.
- Writes `last_tick_at`. The super admin dashboard shows a red banner when it is older than about 10 minutes, and a free uptime monitor alerts on it.
- **Three triggers**, all safe to run together:
  1. cron-job.org, every minute (free per its FAQ)
  2. A scheduled GitHub Actions workflow (free, but can drift and is disabled after 60 days without repository activity)
  3. An opportunistic tick on each webhook and dashboard load
- A missed tick only makes a send a few minutes late. Nothing is lost, because every job stores its `run_at`.

### Exactly-once is not available

No queue gives exactly-once delivery to WhatsApp, and Meta's docs show no idempotency key for sends. The unique key in
`message_sends`, written before the call, is the protection. If the app crashes between the write and the API response, the
record shows "unknown", and the job checks the provider status before retrying.

## Hosting by stage

| Stage | App and jobs | Database | Cost per month |
|---|---|---|---|
| **0: free build and pilot** | Vercel Hobby (non-commercial terms: build and demo only) | Neon free, **fake data only** (short restore window) | $0, plus WhatsApp message fees |
| **1: first paying client** | Render web service + background worker (about $7 each, UNVERIFIED current), or Vercel Pro + a worker elsewhere | Paid Postgres with backups (Render Postgres about $19, or Supabase Pro Mumbai about $25) | about $35-60 |
| **2: 10-50 clients** | Same, larger instances | Point-in-time restore, bigger compute | about $100-200 |
| **3: 200+ clients** | Containers on Render/Railway or Cloud Run Mumbai | Dedicated-CPU database with an SLA | about $350-700 |

Prices come from the 2026-12-22 research and must be re-checked. Details: [10-upgrade-path.md](10-upgrade-path.md).

Render and Railway have no India region (Singapore). The research found **no blanket rule in the DPDP Act requiring data to
stay in India** (UNVERIFIED by a lawyer). If a client contract requires India storage, use Supabase Mumbai or Vercel `bom1`.

### Free-tier facts that shaped this plan

- Vercel Hobby: non-commercial terms; cron runs once a day only.
- Render free: web services sleep after 15 minutes of no traffic; **no free background workers**; free Postgres expires after 30 days.
- Neon free: short restore history. Not for real personal data.
- Free AI tiers: check whether the provider may use submitted text to improve its products before sending real feedback text.

## Environments

- `local`: Docker-free dev uses the Neon free database or a local Postgres.
- `staging`: a copy of production settings with fake data and a test WhatsApp number.
- `production`: created at Stage 1.

## Repository layout (planned)

```
feedback-platform/
  app/                  Next.js routes: dashboards, /r, /p, /api/w/[key], /api/jobs/tick
  lib/
    db/                 Drizzle schema, migrations, withTenant()
    intake/             verification, field mapping, dedupe
    jobs/               JobQueue interface + tick implementation (+ pg-boss adapter later)
    whatsapp/           send, status webhook, templates
    ai/                 AI services behind an interface (providers.ts, analyzer.ts, platform.ts, config.ts)
    auth/               Better Auth setup, role guards
    crypto/             envelope encryption
  tests/                isolation tests, intake tests, job tests
  plan/                 these documents
```

## As built (phase 5): jobs and sending

Code in `lib/jobs/`, `lib/whatsapp/`, `lib/crypto/`, `lib/requests.ts`; routes `POST /api/jobs/tick`, `GET /api/health/ticks`,
`/api/whatsapp/webhook`; tests `jobs`, `sending`, `whatsapp-webhook`, `whatsapp-client`, `crypto`, `routes`.

**The path of one message.** Intake writes the request and its `send_request` job **in the same transaction** (`postgresQueue.schedule(tx, ...)`,
unique per tenant and key, so a retried event cannot queue twice). When it is due, the tick claims it and `sendRequestJob` runs:

1. *One transaction:* lock the request; stop if it is no longer `scheduled`; hold it if the tenant is paused, sending is off, or WhatsApp is not set up;
   cancel it if the customer is on the STOP list; look at earlier sends; write `message_sends` (`queued`, key `req:<id>:<attempt>`, unique).
2. *No transaction:* call WhatsApp.
3. *Second transaction:* record `sent` + Meta's id, or `failed`, or `unknown`.

**Never twice.** A request already sent is skipped. An earlier `queued` row that never reported back is **not** sent again: it becomes `unknown`, the request
`failed`, and an audit line says so (a person checks WhatsApp and resends by hand). A timeout or dropped connection is `unknown`, not `failed`, because the message may have gone.
Only a definite refusal (or a request that never left, e.g. DNS) is retried, as a new attempt with a new key, up to five attempts with 2, 4, 8, 16 minutes between them.

**The tick** (`runTick`): `claim_due_jobs(limit, lease)` takes due jobs with `FOR UPDATE SKIP LOCKED` and leases them for 2 minutes; a lease that runs out
(a crashed tick) makes the job claimable again, and `attempts` counts every claim. Batch of 5, stops starting jobs after 20 seconds and hands the rest back
without using an attempt. Jobs of a paused tenant are not claimed. Each handler runs as its own tenant (`withTenant`).
It records `system_state.last_tick`, and `GET /api/health/ticks` answers 503 when that is older than 10 minutes (point a free uptime monitor at it).

**Three triggers**, all safe together: cron-job.org every minute, the `tick.yml` GitHub workflow every 5 minutes (needs repo secrets `TICK_URL`, `TICK_SECRET`),
and a short opportunistic tick after each accepted webhook (at most once per 30 seconds). The endpoint needs `x-tick-secret` (or a bearer token) equal to `TICK_SECRET`; with no secret set it refuses everything.
cron-job.org settings: URL `https://<host>/api/jobs/tick`, method POST, header `x-tick-secret`, every minute, timeout 30 s. The answer is `{"ok":true,"n":N}`.

**Who sends.** `tenant_whatsapp.sender_mode`: every business sends from its own number (`own`); there is no shared CreatPix number any more (a leftover `shared` row sends nothing). `own` uses the tenant's number, with its token encrypted (AES-256-GCM, per-tenant key derived from `MASTER_KEY` with HKDF, tenant and field bound as associated data, `key_version` for rotation)
and every decryption written to `secret_access_log`; `disabled` holds requests. Set it with `npm run tenant:whatsapp`; turn sending on with `npm run tenant:sending -- --tenant <id> --on --release`.
The template has the body `{{1}}` name, `{{2}}` service (or the business name) and two URL buttons whose `{{1}}` is the request's link token (`/r/{{1}}`, `/p/{{1}}`).

**Meta's webhook** (`/api/whatsapp/webhook`, register it in Meta's dashboard with `WHATSAPP_VERIFY_TOKEN`): every POST must carry a valid `X-Hub-Signature-256` made with `WHATSAPP_APP_SECRET`,
and with no secret configured it refuses everything. Statuses only move forward (`sent`, `delivered`, `read`); a late `failed` never undoes `delivered`; `failed` marks the request failed.
The category Meta reports (`pricing.category`) is stored on the message and on `tenant_whatsapp`; **a change writes an audit entry**, because the category sets the price.
A customer who writes **STOP** (or unsubscribe, opt out, quit, "do not message") is added to the STOP list of **every** business that has them, and what is waiting is cancelled.
The audit line carries no phone number.

**Narrow database functions** (all `SECURITY DEFINER`, executable by `app_user` only, never public): `claim_due_jobs`, `resolve_message`, `resolve_phone`, next to `resolve_source` and `resolve_link`.
`claim_due_jobs` deliberately sees every tenant's due jobs, because the tick is platform-wide; it returns only job metadata, and every handler then works inside one tenant.

**Not built yet:** an automatic reply to STOP (the customer is covered, but not told); a manual "resend" for `unknown` sends and a failed-jobs view (dashboard, phase 7);
the pg-boss adapter (Stage 1); the `/r` and `/p` pages the template buttons point to (phase 6).

## As built (phase 6): the two buttons and the owner alert

The message has two URL buttons. Both carry the request's `link_token` (128 random bits, the only thing that links a visit to a
business and a customer). The token is shape-checked before it touches the database, then resolved through `resolve_link`.

- `/r/<token>` (the Google review button): a route, not a page. It redirects to
  `https://search.google.com/local/writereview?placeid=<id>` using the business's Place ID, validated as `[A-Za-z0-9_-]{10,200}`.
  It records a `link_events` row and moves `sent` to `link_opened` (never down from `escalated`), but only for human opens:
  known preview bots and HEAD requests are sent on uncounted, and a visitor is capped at 60 counted opens an hour. A failure to record
  never stops the redirect. It never asks or gates anything: every customer can reach Google. A missing Place ID gives a plain
  503 page; an unknown, malformed or paused-business token gives 404. Google does not say whether a review was then written, so
  "opened" is the most we claim.
- `/p/<token>` (the private feedback button): a server-rendered form that works without JavaScript. It is one required
  text box (at most 500 characters, no topics) plus a hidden honeypot. It posts to
  `/api/p/<token>`, which accepts form or JSON bodies up to 8 KB.
- `submitPrivateFeedback` (`lib/escalation.ts`): per-visitor limit (10 per 10 minutes) and per-link limit (8 a day); the request
  must be `sent`, `link_opened` or `escalated`; a note is needed. The request row is locked, so
  several submissions at once make one `escalations` row, one status change and one job. A filled honeypot gets a normal-looking
  success and stores nothing. The customer sees "thank you" at once; nothing slow runs in this request.
- `escalation_alert` job: first the summary, then the alert.
  - The summary comes from Gemini through the `Analyzer` interface (`lib/ai/`), tried on the primary and then the fallback model,
    with the rule-based version as the floor. The note is wrapped in `<customer_note>` tags and treated as data, phone numbers and email
    addresses are removed before it leaves, the customer's own number is never sent, and only strict, length-checked JSON is accepted.
    The answer is shown only to the owner and never as HTML. A missing key, a timeout, a bad answer or an HTTP error all fall back.
  - The alert is a WhatsApp template (`tenant_whatsapp.alert_template`) to the business's
    `owner_alert_phone`, with no buttons and body parameters: customer, service, urgency, summary, suggested reply. It uses the same
    `claimSend` guard as the review message (`lib/whatsapp/outbox.ts`, key `alert:<escalation id>:<attempt>`): never sent twice, an
    unclear outcome is recorded `unknown` and not resent, temporary failures retry with backoff, permanent ones end as `failed`.
    `escalations.owner_alert_status` shows `sent`, `failed`, `unknown` or `not_configured`. The feedback is saved in every case.
- Because owner alerts are business-initiated messages, they need an approved template, like the review message. Template
  setup for Meta: two URL buttons `https://<host>/r/{{1}}` and `https://<host>/p/{{1}}` for the customer template; no buttons for the owner alert.
- Not built yet: the dashboard views of escalations, the resend control for `unknown` sends.
