# 06. Roadmap and estimate

Assumes one developer working full-time with Claude's help. **Rough estimate, not measured.** Re-estimate after phase 1.

## Phases

| Phase | Work | Time |
|---|---|---|
| 1. Foundation | Postgres schema with tenants, data layer, project structure, local setup | 3-4 days |
| 2. Inbound | `/w/<key>` receiver, secret check, raw event storage, duplicate handling, field mapping, fake PMS sender for tests | 3-4 days |
| 3. Sending | pg-boss delayed jobs and retries, WhatsApp template send, delivery-status webhook, STOP handling | 4-5 days |
| 4. Client side | Signed `/r` and `/p` links, private form, Gemini escalation, owner alert | 3-4 days |
| 5. Admin | Login, dashboard pages, tenant settings screen | 4-5 days |
| 6. Production | Dockerfile, AWS server and RDS, HTTPS, backups, GitHub Actions deploy | 3-4 days |
| 7. Testing and hardening | Tests, cross-tenant isolation tests, logging and alerts, bug fixes | 3-4 days |

Total about 23-30 working days, so roughly **4-6 weeks** with overlap and buffer.

## Milestones to show sir

1. **End of week 1**: a fake PMS event goes through the full flow against a local database.
2. **End of week 2**: a real WhatsApp message goes out from the staging server.
3. **End of week 3-4**: the real PMS is connected on AWS, with a working dashboard.

## Dependencies outside our code

| Dependency | Impact |
|---|---|
| PMS webhook spec and sample payload from sir | Blocks the real mapping in phase 2. A fake sender is used until then. |
| AWS access (account, permissions, domain) | Blocks phase 6, can take days to approve. Request early. |
| Sir's review rounds | Each round adds days |
| Client agreement wording on consent | Unknown time |
| WhatsApp (tenant #1) | **Not a blocker**: CreatPix is verified and the demo's number, token and templates carry over. |
| WhatsApp for later tenants | Per-tenant number verification, done when each client joins |

## Shorter or longer

- **About 3 weeks**: skip the dashboard in v1 (use database queries and logs), reuse the PMS login, defer STOP handling.
- **7+ weeks**: the PMS has no webhook and we must poll its API, or a second client's integration is added to v1.

## Version 1 scope (summary)

- Postgres with multi-tenant schema
- Webhook receiver with field mapping, CSV upload, Sheet script
- pg-boss delayed sends with retries
- WhatsApp two-button message and status webhook
- Signed `/r` and `/p`, Gemini escalation, owner alert
- Super admin dashboard with login
- AWS deployment with backups

## After version 1

Tenant-user view, per-tenant WhatsApp numbers via Embedded Signup, polling and QR connectors, native Zoho/Razorpay adapters,
queue and hosting upgrades (see the expansion path in [02-architecture.md](02-architecture.md)).
