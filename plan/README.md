# Feedback & Escalation Platform: Production Plan

Plan for turning the CreatPix demo (`projectGoogleReview`) into a production, multi-tenant product.
First tenant: **pms.creatpix.com**. More clients follow, each with their own POS, CRM, sheet or nothing.

Status: **plan, not yet built.** Written 2026-12-18 from the planning discussion and four research passes.

## What the product does

After a service is delivered and paid, the customer gets one WhatsApp message with two equal buttons:

- **Write a Google review**: opens Google's review form. Same page for everyone (no review gating).
- **Tell us privately**: a short form. AI summarises it, the owner gets a WhatsApp alert, and it is logged.

## Documents

| File | Contents |
|---|---|
| [01-decisions.md](01-decisions.md) | Decisions made so far, and what was deliberately left out |
| [02-architecture.md](02-architecture.md) | Tech stack, AWS hosting, how the pieces fit |
| [03-data-model.md](03-data-model.md) | Multi-tenant database design |
| [04-connectors.md](04-connectors.md) | How data gets in: webhook, CSV, Sheet, later options |
| [05-admin-dashboard.md](05-admin-dashboard.md) | Super admin dashboard, roles, pages |
| [06-roadmap.md](06-roadmap.md) | Build phases, estimate, milestones |
| [07-risks-and-compliance.md](07-risks-and-compliance.md) | Google, Meta, consent, security |
| [08-open-questions.md](08-open-questions.md) | What we still need from sir and others |
| [09-market-research.md](09-market-research.md) | Summary of the competitor and integration research |
