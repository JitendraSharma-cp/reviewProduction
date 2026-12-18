# 01. Decisions

## Decided

| # | Decision | Reason |
|---|---|---|
| 1 | Build a **real, production** version. The demo passed. | Sir's request |
| 2 | **No n8n.** All logic lives in our own code. | Sir's request. Business-critical flow should not depend on a visual workflow tool. |
| 3 | First tenant is **pms.creatpix.com**. Sir will provide the webhook and whatever else is required. | The PMS is the first client |
| 4 | **Multi-tenant from day one.** Other clients will bring their own POS, CRM, sheet or nothing. | Retrofitting tenancy later is expensive |
| 5 | **Minimal working version first, but expandable.** | Ship early, avoid over-building |
| 6 | Host on **AWS** (sir confirmed an account exists). | Existing infrastructure |
| 7 | Keep **Next.js + TypeScript + Tailwind + Zod**. Replace Sheets/Redis with **PostgreSQL**. | Reuse what works |
| 8 | **No opt-in screen** in the product. | Sir's request. See consent handling below. |
| 9 | Meta/WhatsApp: CreatPix is already verified and the demo's number, token and templates carry over. Other clients' numbers are verified later, per tenant. | Already done for tenant #1 |
| 10 | A **super admin dashboard** with sign-in, on a domain such as `reviews.creatpix.com` (name to be decided). | Needed to manage tenants |
| 11 | Keep the policy-safe design: **two equal buttons to every customer**, no rating-based routing. | Avoids Google review-gating risk |

## Consent handling (decision 8)

We remove the opt-in checkbox from the UI, but not the rule. WhatsApp's policy requires consent before business-initiated
messages, and India's DPDP Act requires consent for personal data. So:

- Each tenant has a setting: "Consent is collected by the client (contract, onboarding, form)".
- The client agreement states who collects consent.
- Messages include a way to stop ("Reply STOP"), and a stop request blocks all further sends to that number.

## Deliberately NOT in version 1

- Self-serve tenant signup and onboarding screens
- Billing and usage metering
- Per-tenant servers or databases (one shared database)
- Visual field-mapping editor (a JSON config edited by hand is enough)
- Custom domains per tenant
- Kubernetes, multi-region, queues beyond pg-boss
- Rating-based routing (it conflicts with Google policy)
- Dental/medical clients (NMC/Dental Council advertising rules need legal review first)
