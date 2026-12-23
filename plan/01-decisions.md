# 01. Decisions

## Decided

| # | Decision | Reason |
|---|---|---|
| 1 | Build a **real, production** version. The demo passed. | Sir's request |
| 2 | **No n8n.** All logic lives in our own code. | Sir's request. The business-critical flow should not depend on a visual workflow tool. |
| 3 | First tenant is **pms.creatpix.com**. Sir will provide the webhook and whatever else is required. | The PMS is the first client |
| 4 | **Multi-tenant from day one.** Clients bring their own CRM, dashboard, Sheet, Excel, or nothing. | Retrofitting tenancy later is expensive |
| 5 | **Build free first, upgrade when a real client arrives.** See [10-upgrade-path.md](10-upgrade-path.md). | No billing risk during the build. AWS billing surprises were a stated concern. |
| 6 | **TypeScript everywhere.** One Next.js app, Zod, Tailwind, Drizzle ORM. | Reuse what the team knows. Research found no reason for a second language. |
| 7 | **PostgreSQL** replaces Redis and Google Sheets as the source of truth. Plain Postgres only, no vendor-specific features. | Keeps a later move (Render, Supabase, AWS) to days, not a rewrite |
| 8 | **Jobs run behind a `JobQueue` interface.** Free stage: jobs table plus a tick endpoint. Paid stage: pg-boss on a small always-on worker. | Swap the engine without touching business logic |
| 9 | **Client owners get their own dashboard**, in addition to the super admin dashboard. For clients with no system at all, the dashboard is how they manage everything (quick-add, import, QR form). | Clients without a CRM still need a way in |
| 10 | **Login: Better Auth**, self-hosted, our own tables. 2-step verification required for super admins. | 2FA, invites and roles without writing security code ourselves. **Verify** password reset and session revocation in its docs before committing. |
| 11 | **No opt-in screen** in the product. | Sir's request. See consent handling below. |
| 12 | Meta/WhatsApp: CreatPix is verified. The demo's number, token and templates carry over for tenant #1. Other clients get their own number later through Embedded Signup. | Already done for tenant #1 |
| 13 | Keep the policy-safe design: **two equal buttons to every customer**, no rating-based routing. | Avoids Google review-gating risk |
| 14 | **Utility-style, transactional message wording. No marketing content.** We cannot promise Meta will label it "utility". | Meta assigns and can change the category. See [07-risks-and-compliance.md](07-risks-and-compliance.md). |
| 15 | The **old demo keeps running** for sir's presentations until the new app can replace it. | The demo already works with the PMS |
| 16 | Use **company-owned accounts** (Vercel, database host, Meta, email) from the start, not personal ones. | Avoids a painful ownership transfer later |
| 17 | **AWS is a later option**, not a starting point. | No billing risk now. The design keeps the move cheap. |

## Consent handling (decision 11)

We remove the opt-in checkbox from the UI, but not the rule. WhatsApp's policy requires consent before business-initiated
messages and requires businesses to honour opt-outs. India's DPDP Act requires consent for personal data. So:

- Each tenant has a setting: "Consent is collected by the client (contract, onboarding, bill, form)".
- The client agreement states who collects consent.
- Messages include a way to stop, and a stop request blocks all further sends to that number (the `suppressions` table).
- The QR form (customer enters their own number) records the moment the customer submitted it.

## Deliberately NOT in the first six months

- Schema-per-tenant or database-per-tenant (shared schema with row-level security is enough)
- Writing our own auth code, SSO/SAML, or an API-key marketplace
- Kubernetes, microservices, a second language, a Redis cluster
- Visual workflow builder, custom webhook delivery platform
- Billing automation and usage metering
- Per-tenant custom domains and branding
- Real-time features, a data warehouse
- Rating-based routing (conflicts with Google policy)
- Dental and medical clients (advertising rules need legal review first)
