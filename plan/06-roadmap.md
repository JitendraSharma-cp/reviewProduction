# 06. Roadmap

Estimate for one developer working with Claude, full time: about **6-8 weeks** for version 1 (Stage 0, the free build).
This is a judgement, not a measurement. Re-estimate after phase 2. Phases overlap in practice.

## Phases

| # | Phase | Work | Days |
|---|---|---|---|
| 1 | **Foundations** | Project setup, Drizzle, migrations, environment handling, CI (lint, typecheck, tests) | 2-3 |
| 2 | **Data and isolation** | All tables, two database roles, forced RLS, `withTenant()`, **the isolation test suite in CI** | 4-5 |
| 3 | **Intake** | `/api/w/<key>` with secret check, raw-event storage, dedupe, field mapping, trigger rule, held state, replay. A fake PMS sender. The PMS as tenant #1. | 4-5 |
| 4 | **Other inputs** | Sheet script and guide, CSV/Excel import, quick-add, QR/link form with abuse controls | 5-6 |
| 5 | **Jobs and sending** | `JobQueue` interface, jobs table, tick endpoint with leases, three triggers, health banner. `message_sends`, WhatsApp send, status webhook, STOP and suppression list, template category tracking | 5-6 |
| 6 | **Customer pages and escalation** | Signed `/r` and `/p`, Gemini summary, owner alert | 4 |
| 7 | **Login and dashboards** | Better Auth, roles, invites, 2FA for super admins, the super admin dashboard, the client owner dashboard | 8-10 |
| 8 | **Hardening** | Tests across phases, Sentry, JSON logs, uptime check, backup restore drill, client data agreement, setup guides | 4-5 |

Total about 36-44 working days.

## Milestones to show sir

1. **End of phase 3 (about week 2):** a fake PMS event goes through intake, is stored, and duplicates are ignored. Tenant isolation tests pass.
2. **End of phase 5 (about week 4):** an event becomes a real WhatsApp message after the delay, using a test number.
3. **End of phase 7 (about week 6-7):** the real PMS is connected, with a working super admin dashboard and a client owner dashboard.

## Run in parallel from day one (these have lead time)

| Task | Why now |
|---|---|
| Start **Meta business verification and Tech Provider App Review** | Needed for per-client numbers. Verification time is unclear (third-party guides say 1 to 14 business days, sometimes up to 4 weeks, UNVERIFIED). |
| Submit one **transactional template** for CreatPix's own number, check its category | Meta decides the category. Know the real cost before quoting clients. |
| Pull **Meta's India rate card** (CSV) | The per-message figures in this plan come from third parties. |
| Ask sir the PMS questions in [08-open-questions.md](08-open-questions.md) | The payload shape blocks real mapping |
| Create **company-owned accounts** (hosting, database, Meta, email) | Avoids ownership transfer later |
| Check the **Gemini** free-tier data terms | Private feedback text is sensitive |
| Draft the **client data agreement** (CreatPix as processor, client as data owner) | Needed before any real client |

## What changes the estimate

- **Shorter:** drop the client owner dashboard from v1 (super admin enters data for clients), or skip the QR form.
- **Longer:** the PMS has no webhook and needs a polling adapter, a second client's integration is added to v1, or Meta verification blocks per-client numbers.

## After version 1

Stage 1 upgrade when the first real client arrives: see [10-upgrade-path.md](10-upgrade-path.md). Then polling adapters,
payment-gateway presets, a mapping wizard for clients, email sending, and per-client WhatsApp numbers through Embedded Signup.
