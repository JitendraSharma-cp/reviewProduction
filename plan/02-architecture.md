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
| AI | Gemini, **private feedback only**, behind a small interface |
| Errors and logs | Sentry, JSON logs carrying `tenant_id`, `request_id`, `job_id` |

## Request flow

```
Client system / Sheet script / CSV upload / quick-add / QR form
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
    "Tell us privately"     -> /p/<token> -> form -> Gemini summary -> owner WhatsApp alert -> escalation row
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
- Free Gemini tier: check whether content may be used to improve Google products before sending real feedback text.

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
    ai/                 Gemini behind an interface
    auth/               Better Auth setup, role guards
    crypto/             envelope encryption
  tests/                isolation tests, intake tests, job tests
  plan/                 these documents
```
