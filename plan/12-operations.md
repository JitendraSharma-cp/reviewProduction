# 12. Operations: setup, monitoring, backups

How to put the build on the free stack and keep it healthy. Everything here is written from the code as built. Items marked
**UNVERIFIED** were not checked against the vendor's own page or a live account.

## 1. Environment variables

Set these in `.env` locally and in the Vercel project (Settings, Environment Variables) for Production. `.env.example` lists all
of them with comments. Never paste real values into chat, tickets or the repository.

| Variable | Needed for | Notes |
|---|---|---|
| `DATABASE_URL_DIRECT` | migrations, scripts, backups | Neon direct string. Table owner: never used by the running app. |
| `DATABASE_URL_POOLED` | optional | Not used by the app today. |
| `APP_DATABASE_URL` | the app | Role `app_user`, made by `npm run db:setup-app-role` (it prints nothing and writes the line to `.env`). Copy that value to Vercel. |
| `ADMIN_DATABASE_URL` | super admin pages | Role `admin_user`, made by `npm run db:setup-admin-role`. |
| `BETTER_AUTH_SECRET` | login | 32 or more random characters. Changing it signs everyone out. |
| `APP_BASE_URL` | login cookies and invite links | The public address, no trailing slash. |
| `MASTER_KEY` | tenants with their own WhatsApp number | 32 bytes, base64. **Losing it makes stored tenant tokens unreadable.** Store a copy outside the database. |
| `TICK_SECRET` | the job tick | 16+ characters. |
| `WHATSAPP_API_VERSION` | the WhatsApp API version (default v25.0) | Each business has its own phone number ID, token and template names, set in the admin dashboard. There is no platform-wide number. |
| `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` | Meta's webhook | See section 2. |
| `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL` | AI summary | Optional legacy fallback. The platform's AI service is normally set on the admin **AI service** page (any provider). A business with its own key uses that instead. With no key anywhere the rule-based summary is used. |
| `SENTRY_DSN` | error reports | Optional. |
| `BACKUP_KEY` | backups | Optional. If unset a key is derived from `MASTER_KEY`. |

Add `NEXT_PUBLIC_*` values before the first build: they are baked in at build time.

## 2. WhatsApp setup (Meta)

1. **Templates** (WhatsApp Manager, Message templates). Submit all four and wait for **Approved**. The two below are needed
   to send at all; the apology and "resolved" templates are in [14-customer-flow.md](14-customer-flow.md):
   - *Client template*, language `en` (the same template under other language codes, such as `hi` and `gu`, is optional: the app asks for the tenant's language and falls back to another code if Meta reports the template missing): a body with **two** variables and
     **two URL buttons**. Body `{{1}}` is the customer's name and `{{2}}` the service or business name. Button 1 is
     "Write a Google review" with the URL `https://<APP_BASE_URL host>/r/{{1}}`. Button 2 is "Tell us privately" with
     `https://<host>/p/{{1}}`. Keep the wording transactional ("Hi {{1}}, thank you for choosing {{2}}. How was your visit?"). No offers, no
     "rate us 5 stars". Meta assigns the category (utility or marketing) and can reclassify it; the app records the category on every send.
   - *Owner alert template*, no buttons, **five** body variables in this order: customer name, service, urgency, summary, suggested reply.
2. **Webhook** (App dashboard, WhatsApp, Configuration): callback URL `https://<host>/api/whatsapp/webhook`, verify token = `WHATSAPP_VERIFY_TOKEN`.
   Subscribe to `messages`. `WHATSAPP_APP_SECRET` is the app's secret from the app settings; every POST is rejected without a valid
   `X-Hub-Signature-256`. This is how delivery status and STOP replies reach the app.
3. **Test first:** run `npm run tenant:whatsapp` and `npm run tenant:sending` for one tenant, send to your own number, and check
   the status moves sent, delivered, read in the business's **Messages** tab (Businesses, pick the business).
4. **Start in parallel, they take days:** business verification and, for per-client numbers, Tech Provider App Review (see `07`).

## 3. The job tick (cron-job.org)

Delayed sends and retries only run when something calls the tick.

1. Create a cron-job.org account (free). Cron job: `POST https://<host>/api/jobs/tick`, every minute, header `x-tick-secret: <TICK_SECRET>`.
2. Limits checked on cron-job.org's FAQ on 2026-12-22: 30-second timeout, 64 KB response, the job is **switched off after more than
   25 failures in a row**, no promise on punctuality. The tick answers a few bytes and stops starting jobs after 20 seconds.
   Terms of use for commercial traffic were not checked (UNVERIFIED).
3. Add a second, independent trigger so one outage does not stop sends: a GitHub Actions workflow on a 5-minute schedule that posts to
   the same URL with the secret from a repository secret (GitHub may delay or pause scheduled runs, so it is a backup only).
4. Jobs are claimed with `FOR UPDATE SKIP LOCKED` and sends are guarded by a unique key, so two triggers at once cannot double-send.

## 4. Watching it

| Check | How |
|---|---|
| Is the site up | Any uptime monitor (UptimeRobot free, 5-minute interval) on `GET /api/health`. |
| Are delayed sends going out | Monitor `GET /api/health/ticks`: 200 while the last tick was under 10 minutes ago, **503 when not**. The super admin overview shows the same as a red banner. |
| Errors | Set `SENTRY_DSN` (Sentry free plan, one project). The app sends the message, error type and a short stack with digits and addresses masked, plus tenant, request and job ids. Check that the first real error appears in Sentry: this was written to Sentry's public envelope format and **not tested against a live project**. |
| Logs | One JSON line per event on stdout (Vercel Logs). Values under keys like token, phone, email, message are replaced by `[redacted]`. Search by `tenantId`, `requestId`, `jobId`. |
| Failed or unknown sends | the business's **Messages** tab filtered by status, and its **Jobs** tab. An "unknown" send is one where Meta's answer was lost: it is **never retried automatically** (to avoid a double message). Check Meta's dashboard; there is no resend button yet, so if the message never arrived, contact the customer another way. |
| Held events | the business's **Events** tab shows webhook events that were stored but not processed; **Replay** re-runs one after fixing the mapping. |

## 5. Backups and the restore drill

Neon's free plan keeps only a short history (hours), so take your own copy.

```
npm run backup                                  # writes backups/feedback-<time>.fpb
npm run backup -- --drill backups/<file>.fpb    # restore into a scratch schema, compare counts, drop it
```

- The file is **AES-256-GCM encrypted** (key from `BACKUP_KEY`, else derived from `MASTER_KEY`). It holds every table's rows except
  sessions, verification codes and login rate limits. Tenant WhatsApp tokens stay encrypted inside it.
- It is **data only**: to restore for real, create an empty database, run `npm run db:migrate`, then load the rows. The drill proves the
  file decrypts and every table loads with the same row count. It does not touch the live tables. A loader for a full disaster restore
  (with the roles) is not written: do the first full restore by hand while it is still cheap, and keep this note up to date.
- **Do this:** a backup after every schema change and at least weekly, copied off this machine (cloud storage you control). Run the drill
  monthly and after each change to `BACKUP_TABLES` in `lib/backup/index.ts`. A test fails if a new table is not listed there.
- Keep `BACKUP_KEY` / `MASTER_KEY` apart from the files. A backup without the key is unreadable by design.
- **Free-tier rule:** no real customer data until the paid upgrade in `10-upgrade-path.md` (point-in-time restore, longer history).

## 6. Security checklist before the first real client

- [ ] Hosting plan allows commercial use (Vercel Hobby does not).
- [ ] Neon (or RDS) plan with at least 7 days of restore history, in a company-owned account.
- [ ] `ADMIN_DATABASE_URL` and `APP_DATABASE_URL` set on the host, the owner string only in a place that runs migrations.
- [ ] Every super admin has 2-step verification on (the app forces it) and the backup codes are stored.
- [ ] Meta webhook signature secret set; `/api/whatsapp/webhook` rejects an unsigned POST (tested in the suite).
- [ ] Uptime monitor on `/api/health` and `/api/health/ticks`, both triggers on the tick.
- [ ] Sentry DSN set and one test error seen.
- [ ] A backup taken, copied off-site and drilled.
- [ ] Data processing agreement signed with the client (`13-data-agreement.md`), after a lawyer's review.
- [ ] AI: a paid key for the chosen service, or a decision to run rule-based only (free tiers may use content to improve the provider's products). Set it on the admin "AI service" page.

## 7. Known limits of the free build

- The tick depends on free cron services with no punctuality promise. A late tick delays sends, it does not lose them.
- Free Neon scales to zero, so the first request after a quiet period is slower.
- No email sender: invite and reset links are copied by hand from the dashboard.
- The security headers' CSP allows inline scripts (Next.js needs them without a nonce setup). It blocks framing, plugins, off-site forms
  and every third party. Tightening to nonces is a later step.
- Staff accounts exist in the schema but have no screens.
