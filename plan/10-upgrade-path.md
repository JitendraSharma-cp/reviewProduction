# 10. Upgrade path: free now, paid when a real client arrives

Prices are from the 2026-12-22 research (vendor pages) and change often. **Re-check every price before budgeting or quoting.**
WhatsApp per-message fees are extra at every stage.

## Stages

| | **Stage 0: build and pilot** | **Stage 1: first paying client** | **Stage 2: 10-50 clients** | **Stage 3: 200+ clients** |
|---|---|---|---|---|
| App hosting | Vercel Hobby (non-commercial: build and demo only) | Render web service, or Vercel Pro | Same, larger | Containers on Render/Railway, or Cloud Run Mumbai |
| Jobs | Jobs table + tick endpoint + 3 triggers | **pg-boss** on a small always-on worker | Same | Same, or Inngest / Temporal / Hatchet if flows get complex |
| Database | Neon free (**fake data only**) | Paid Postgres with backups | Point-in-time restore, bigger compute | Dedicated-CPU database with an SLA |
| AI | Gemini free tier (fake data) | Paid key, or confirmed data terms | Same | Same |
| Email | None (copyable invite links) | Add an email sender | Same | Same |
| WhatsApp | CreatPix's number | CreatPix's number for the first client | **Per-client numbers** via Embedded Signup | Same, consider Solution Partner or a BSP for invoicing |
| Cost per month | **$0** | **about $35-60** | about $100-200 | about $350-700 |

## Upgrade list

| # | Upgrade | Trigger | What changes | Code impact |
|---|---|---|---|---|
| 1 | **pg-boss on an always-on worker** | The first real client's data | Add `worker.ts`, start command `node worker.js`, a paid worker plan (about $7 a month, UNVERIFIED) | One adapter behind `JobQueue` (about 1-2 developer-weeks per the research). Drain in-flight delayed jobs. |
| 2 | **Paid hosting + Dockerfile** | Same | Move from Vercel Hobby (Vercel Pro is another option) | None, plus a Dockerfile |
| 3 | **Paid Postgres with backups** | Same | Create the database, run migrations, restore a dump, change `DATABASE_URL` | None |
| 4 | **Paid Gemini key** | Same | Environment variable | None |
| 5 | **Email sender** (invites, password reset) | Many owner accounts | Replace copyable links with emails | A mailer interface with a console fallback |
| 6 | **Point-in-time restore, larger database** | A second paying client, or late sends | Plan upgrade | None |
| 7 | **Per-client WhatsApp numbers** (Embedded Signup v4, Tech Provider) | About the tenth client, or any client wanting their own number | "Connect WhatsApp" screen. Stay under 10 onboardings per 7 days until verified. | The per-tenant config table already exists |
| 8 | **Polling adapters** | A client with an API but no webhook | New worker job per adapter | New adapter files only |
| 9 | **Payment-gateway presets** (Razorpay, Cashfree, Zoho Books) | A client on one of them | Mapping presets | Config only |
| 10 | **Client mapping wizard** | Setup becomes a bottleneck | Dashboard screen | UI only |
| 11 | **Key management service** for the master key | An audit or contract demand | Move the master key; `key_version` already exists | Small |
| 12 | **AWS** (SES for email, S3 for backups, or a full move to Mumbai) | A contract, or sir asks for it | RDS or Aurora PostgreSQL in `ap-south-1`, ECS/Fargate or App Runner, EventBridge/SQS if jobs outgrow Postgres | None if we keep plain Postgres, Docker and the `JobQueue` interface |
| 13 | **Usage metering and billing** | Charging clients per message | New tables and screens | New code |

## Gate before any real client data

All of these must be true before a real customer's phone number is stored:

1. Paid hosting and paid database with backups are running, and a restore has been **tested**.
2. pg-boss worker is deployed, and the failed-job alert works.
3. The isolation tests pass in CI.
4. The client agreement (CreatPix as processor) is signed, and a retention period is set.
5. The Gemini key and terms are suitable for personal data.
6. The WhatsApp template is approved, and its category and cost are known.
7. Error alerts reach a person.

## Moving to AWS later

Plain Postgres, Docker, and the `JobQueue` interface keep this to days of work, not a rewrite. Setup notes:

- Amplify Hosting cannot reach a private RDS (an open issue at the time of research), so use ECS, App Runner or EC2 for a full move.
- AWS has no hard spending cap. Set a **budget alarm on day one**.
- At this size AWS costs about the same or slightly more than Render, with more setup. It pays off in contracts, compliance and India region, not in price.
- Cheap early AWS uses: SES for email and S3 for encrypted nightly `pg_dump` backups at a second vendor.

## Disaster recovery basics (from Stage 1)

- Provider point-in-time restore for quick fixes, plus a nightly encrypted `pg_dump` stored with a different vendor.
- A monthly **restore drill** into a scratch database, with a smoke test. Backups are not real until a restore is tested.
- Keep the code in git, secrets in a password manager, DNS at a separate provider, and a one-page "rebuild on another host" runbook.
- Webhooks are stored before processing, so retries and replays do not lose data if the app is down.
