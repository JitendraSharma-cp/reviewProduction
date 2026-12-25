# Feedback & Escalation Platform: Production Plan

Plan for turning the CreatPix demo (`projectGoogleReview`) into a production, multi-tenant product.
First tenant: **pms.creatpix.com**. More clients follow: restaurants, salons and similar businesses,
each with their own CRM, dashboard, Google Sheet, Excel file, or nothing at all.

Status: **phases 1 to 8 built** on the free stack (see each file's "As built" notes and `12-operations.md`; real sends, Meta and the live PMS are not yet exercised). Originally a plan. Rewritten 2026-12-22 after four research passes (job engines, WhatsApp at scale,
multi-tenant architecture, hosting and database). The first version of this plan (2026-12-18) assumed AWS, EC2 and
pg-boss from day one. That is replaced by the staged approach below.

## What the product does

After a service is completed and paid, the customer gets one WhatsApp message with two equal buttons:

- **Write a Google review**: opens Google's review form. Same page for everyone (no review gating).
- **Tell us privately**: a short form. AI summarises it, the business owner gets a WhatsApp alert, and it is logged. The
  customer gets an apology, and once the owner marks it resolved, one request for a review (see `14`).

The business owner sees everything in **their own dashboard**. CreatPix staff manage all businesses in a **super admin dashboard**.

## The plan in one paragraph

Build **free first** (a pilot on free tiers, fake data only), written so nothing is tied to a host. When the first real
client's data is about to be stored, **upgrade** the hosting, database and job engine (about $35-60 a month). Grow in
stages after that. AWS stays open as a later option. Every client data source (webhook, Sheet, Excel/CSV, quick-add,
polling) becomes the same internal event, so the rest of the system does not care where data came from.

## Documents

| File | Contents |
|---|---|
| [01-decisions.md](01-decisions.md) | Decisions made, and what is deliberately left out |
| [02-architecture.md](02-architecture.md) | Stack, how the pieces fit, the job engine, the staged hosting |
| [03-data-model.md](03-data-model.md) | Multi-tenant database design and isolation rules |
| [04-connectors.md](04-connectors.md) | Every way a client's data can get in, including "nothing at all" |
| [05-dashboards.md](05-dashboards.md) | Super admin dashboard, client owner dashboard, login and roles |
| [06-roadmap.md](06-roadmap.md) | Build phases, estimate, milestones, parallel tasks |
| [07-risks-and-compliance.md](07-risks-and-compliance.md) | Google, Meta, consent, privacy, security, operations |
| [08-open-questions.md](08-open-questions.md) | What we still need from sir, Meta, and ourselves |
| [09-market-research.md](09-market-research.md) | Competitor and integration research (2026-12-18) |
| [10-upgrade-path.md](10-upgrade-path.md) | What to upgrade, when, and what changes |
| [11-research-2026-12-22.md](11-research-2026-12-22.md) | Notes and sources from the four architecture research passes |
| [12-operations.md](12-operations.md) | Environment variables, Meta and cron setup, monitoring, backups and the restore drill, launch checklist |
| [13-data-agreement.md](13-data-agreement.md) | Draft points for the client data agreement (lawyer to review) |
| [14-customer-flow.md](14-customer-flow.md) | The customer flow from every data source to "resolved", and the four WhatsApp templates |

## How to read the evidence

Research is mostly vendor documentation and third-party articles. Items we could not confirm on the vendor's own page are
marked **UNVERIFIED**. Prices change: re-check any price before quoting it to a client or budgeting it.
