# 02. Architecture

## Tech stack

| Layer | Technology | Note |
|---|---|---|
| Framework | Next.js 15 (App Router), React 19 | From the demo |
| Language | TypeScript | From the demo |
| Styling | Tailwind CSS, lucide-react | From the demo |
| Validation | Zod | From the demo |
| Database | **PostgreSQL** (AWS RDS) | Replaces Google Sheets and Upstash Redis |
| ORM | **Drizzle** (Prisma is an acceptable alternative) | Decide in phase 1 |
| Jobs / delays / retries | **pg-boss** (runs on the same Postgres) | Replaces n8n wait nodes, SQS, EventBridge |
| WhatsApp | Meta WhatsApp Cloud API | Same API as the demo |
| AI summary | Gemini behind a small interface | Swappable |
| Login | Auth.js (or the PMS login if sir allows) | New |
| Tests | Vitest (logic), Playwright (main flow) | New |
| Not used | n8n | Sir's request |

## Hosting on AWS (minimal)

```
Domain (reviews.creatpix.com, name TBD)
        |
 1 EC2 server  -- one Docker container: Next.js app + job worker (same code)
        |
 PostgreSQL on RDS (automatic backups)
```

| Piece | Choice |
|---|---|
| App and worker | One Docker container on one EC2 instance (Lightsail is an alternative) |
| Database | RDS PostgreSQL, small instance, backups on |
| HTTPS | Caddy on the server (free Let's Encrypt certificates) |
| Secrets | `.env` file on the server, or SSM Parameter Store |
| Logs | Container logs plus a free uptime monitor |
| Deploy | GitHub Actions: build, push, restart |

Ask sir whether the server or database behind `pms.creatpix.com` can be shared, to avoid buying new infrastructure.

### Expansion path (add when needed)

| Add | When |
|---|---|
| ECS Fargate, load balancer, CloudFront, WAF | Traffic or uptime needs grow, zero-downtime deploys needed |
| SQS, EventBridge Scheduler, Lambda | Many thousands of events per day, or Postgres jobs become a bottleneck |
| Secrets Manager | Many tenants with their own secrets, or audit requirements |
| CloudWatch alarms, Sentry | First production client (failed sends need an alert) |
| Terraform | A second environment or a second developer |

Providers (WhatsApp, AI, job queue) sit behind small interfaces, so swapping pg-boss for SQS or Gemini for another model touches one file.

### Known trade-off

One server is a single point of failure. Acceptable for internal use and the first clients. Mitigations: ask the PMS to retry failed webhooks, keep database backups, add an uptime alert.

## Request flow

```
Source (PMS webhook / CSV / Sheet script)
   -> /w/<tenantKey>        verify secret, save raw event, return 200 fast
   -> standard event        mapped from the tenant's field mapping
   -> duplicate check       by tenant + external id
   -> delayed job           pg-boss, "send in N hours", retries
   -> WhatsApp send         tenant's number, token, template
   -> status webhook        delivered / read / failed / STOP
Customer taps a button
   -> /r/<signed-id>        records "Review Link Opened", redirects to the same Google page
   -> /p/<signed-id>        private form -> AI summary -> owner WhatsApp alert -> stored
```

## What carries over from the demo

- Next.js, TypeScript, Tailwind, Zod
- The two-button message and wording
- `/r` and `/p` behaviour (same Google page for everyone, bot-click filtering)
- Gemini escalation with rule-based fallback
- Sanitising and validation helpers

## What gets replaced

| Demo | Production |
|---|---|
| Google Sheet as data store and input | PostgreSQL, plus Sheet as an optional connector |
| Upstash Redis blob | PostgreSQL tables |
| In-process countdown | pg-boss delayed jobs |
| Guessable IDs (`CPX-204`) | Signed, unguessable links |
| Open `/demo` | Login-protected dashboard |
| Env vars for WhatsApp, Place ID | Per-tenant settings in the database |
| Vercel | AWS |
