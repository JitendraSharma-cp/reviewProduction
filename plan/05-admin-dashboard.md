# 05. Admin dashboard

A login-protected dashboard in the same Next.js app, on a domain such as `reviews.creatpix.com` (name to be decided).

## Roles

| Role | Who | Sees |
|---|---|---|
| **Super admin** | CreatPix team | All tenants. Creates and edits tenants, sets WhatsApp credentials, Place ID, field mapping. Sees webhook logs and failures. Can pause a tenant. |
| **Tenant user** (later) | A client's owner or manager | Only their own data: sends, private escalations. No technical settings, no other tenants. |

Version 1 builds the **super admin** fully. The tenant view is only prepared in the data model: every user has `role` and an
optional `tenant_id`, and every query filters by tenant. Switching on the tenant view later should not need an auth rewrite.

## Pages in version 1

1. **Login** (email and password, or Google sign-in limited to `@creatpix.com`), plus 2-step verification for super admins
2. **Tenants**: list, create, edit, pause
3. **Tenant settings**: WhatsApp number and token (hidden after saving), Google Place ID, templates, delay, alert recipients, webhook URL and secret to copy, field mapping, consent setting
4. **Events**: every inbound event with status (processed, failed, duplicate) and a replay button
5. **Messages**: every WhatsApp send with status (sent, delivered, read, failed) and the error
6. **Escalations**: private feedback with AI summary, urgency, owner alert status
7. **Health**: failed jobs and recent errors
8. **CSV upload** per tenant

## Security rules

- Every dashboard page and admin API route requires login, checked **in server code**, not just hidden in the UI.
- Audit log of who changed what. Secrets are redacted in the log.
- Never display a saved token again.
- The demo's open `/demo`, `/api/state`, `/api/trigger` and `/api/reset` do not carry over.
- Optionally serve the short customer links (`/r`, `/p`) from a separate domain so a dashboard issue cannot affect them.
