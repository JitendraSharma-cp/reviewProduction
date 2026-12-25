# 05. Dashboards, login and roles

One Next.js app serves both dashboards, on a domain such as `reviews.creatpix.com` (name to be decided). Customer pages
(`/r`, `/p`) and webhook routes live in the same app. The short customer links can later move to a separate domain so a
dashboard problem cannot affect them.

## Roles

| Role | Who | Sees and can do |
|---|---|---|
| **Super admin** | CreatPix team | Every tenant. Creates, edits and pauses tenants. Sets WhatsApp credentials (masked after saving), Place ID, field mappings, templates. Webhook logs, failures, replay. Health. Audit log. |
| **Owner** | A client's business owner | Only their own business: customers, request statuses, private complaints with AI summary and suggested reply, stats, quick add, import, limited settings. **No tokens, no technical settings, no other tenants.** |
| **Staff** | A client's employee | Quick add and a read-only view. Can be added later. |

Every user has a membership (`role`, `tenant_id`; null for super admin). Every query filters by tenant, and RLS enforces it.

## Super admin dashboard (version 1)

1. **Tenants:** list, create, edit, pause.
2. **Tenant settings:** WhatsApp number and token (hidden after saving), template names and last known category, Google Place ID, delay, owner alert number, consent setting, pilot allow-list.
3. **Sources:** per tenant, the webhook URL and secret to copy, field mapping, trigger rule, a **test with a sample payload**, enable or disable.
4. **Events:** every inbound event with status (processed, failed, duplicate, held) and a replay button.
5. **Messages:** every WhatsApp send with status (sent, delivered, read, failed), template category, and the error.
6. **Escalations:** private feedback across tenants.
7. **Health:** failed jobs, `last_tick_at` banner (free stage), recent errors, per-tenant failure rate.
8. **Users and invites:** create the first super admins by script, invite owners by link.
9. **Audit log.**

## Client owner dashboard (version 1)

1. **Home:** requests sent, links opened, private complaints, a simple weekly view.
2. **Customers and requests:** a list with status per request.
3. **Quick add:** name, WhatsApp number with country code, service.
4. **Import:** Excel or CSV, with column mapping and a preview.
6. **Feedback:** private complaints with the AI summary, urgency, and a suggested reply.
7. **Settings (limited):** Google Place ID, owner alert number, pause sending. Delay within allowed limits.
8. **Team:** invite staff (later).

## Login and security

- **Better Auth**, self-hosted, with a Drizzle adapter. User and session tables stay in our own Postgres to avoid lock-in.
- **No public signup.** The first super admins are created by a one-time script. Owners join by an **invite link** (copyable at first; emailed once an email sender exists).
- **2-step verification (TOTP)** required for super admins, optional for owners, with backup codes.
- **Sessions:** httpOnly, Secure, SameSite cookie. **Not** `localStorage`: any cross-site-scripting bug could steal a stored token.
- **Brute force:** rate limit login attempts per email and per IP.
- **Session revocation:** ending sessions after a password change. **Verify** that Better Auth supports this, or add a `password_changed_at` check.
- **Password rules:** minimum length, checked against common breached passwords.
- Every dashboard page and API route checks the session **in server code**, not just in the UI.
- Audit log of who changed what. Secrets are redacted in the log. A saved token is never shown again.
- The demo's open `/demo`, `/api/state`, `/api/trigger` and `/api/reset` do not carry over.

## Patterns worth copying from the pixchat project

A sibling internal project (`pixchat/AI-automation`, Python/FastAPI) has a mature auth design that was reviewed on 2026-12-22.
Copy the **ideas**, not the code:

- Argon2 password hashing, with a dummy-hash check so unknown emails take the same time.
- Re-reading the user and tenant from the database on **every** request, so a suspended tenant or disabled user is blocked at once.
- A `password_changed_at` timestamp that invalidates all older sessions.
- One-time reset and invite tokens stored only as hashes, with expiry, deleted after use.
- Rate limits that do not reveal whether an email exists, with a lock against parallel guessing.
- A tenant isolation test.

What not to copy: tokens in `localStorage`, open signup, and the absence of 2FA.

## As built (phase 7)

**Login:** Better Auth, email and password only, no public sign-up. The first super admin comes from `npm run admin:create`, which
prints a one-time 24-hour link. Passwords are 12 to 128 characters and checked against a breach list (the check fails open with a
warning if the service is unreachable). Sessions last 7 days in an httpOnly, SameSite=Lax cookie (Secure on https) and are
revoked when the password is reset. Sign-in is limited to 8 tries in 5 minutes per address and 10 in 15 minutes per email. TOTP
2-step verification with 10 backup codes: **required for super admins** (`requireAdmin()` sends them to `/account?setup2fa=1`),
optional for owners. Invite and reset links are copied by hand until an email sender exists.

**Super admin (`/admin`):** the top bar has only Overview (with a health card that shows when the cron tick has gone quiet),
Businesses and Super admins (invite another, delete one; you cannot delete yourself or the last one). Everything else lives
inside one business, as tabs, so nothing from different businesses is mixed on a page: **Settings** (collapsible sections:
sending, review settings, missing details, AI summaries, WhatsApp sender, sources with a sample-payload check, rename, delete), **People** (invite, reset link, disable, delete),
**Events** (with replay), **Messages**, **Private feedback**, **Jobs** and **Audit log**. Phone numbers are masked.
Deleting a business needs its exact name typed, removes everything it owns and the people who belonged only to it, and
cannot be undone; its own audit entries go with it, so a line is written to the server log. Every business sends from its own
WhatsApp number: there is no shared CreatPix number and no language setting.

**Every business configures its own:** Google Place ID, owner alert number, delay, sending, WhatsApp number and templates, sources
(mapping and trigger rule), the name and service label used when a sender leaves them out, the business's default country, and AI summaries (on or off, and its own Gemini key). The owner can change the first
group; limits, model names, the WhatsApp sender and sources are for the super admin.

**A sender may give only a number.** The WhatsApp number is the only thing an event must carry. No name: the business's stand-in
("there") is used, and a real name that arrives later replaces it (a real name is never replaced by the stand-in). No service: the
business's default label, or the business name. No status: the trigger rule decides. No event ID: the same number is not asked again
within the business's repeat window. The super admin can paste a sample payload under a source and see exactly what would be read
from it, which fields were missing, and every path in it, so a CRM with odd field names can be mapped without sending test events.

**AI service:** any of nine services (Gemini, Claude, ChatGPT, Grok, Groq, Perplexity, Mistral, DeepSeek, OpenRouter). A business
uses its own service, key and models when it has set them; otherwise the platform's, which a super admin sets on the **AI service**
page (stored encrypted; the `GEMINI_*` environment variables are only a legacy fallback). With AI off, or nothing set anywhere,
the plain rule-based summary is used and the owner is still alerted. Each form has a **Test it** button.

**Wait before sending:** set in hours, minutes and seconds. The shortest is 10 seconds (the default). Owners can go up to 24
hours, super admins up to 7 days. The one-minute tick means a send can run up to a minute after the wait ends.

**Locked features:** when the super admin switches a source off (quick add, file import or Google Sheet), the owner's
matching menu entry shows a lock, the page says "locked, ask your provider to enable it", and the server refuses the action
with the same message.

**Business owner (`/app`):** requests with filters, search and CSV export, private feedback with the AI summary and suggested
reply, quick add, file import (preview, then batches of 200, duplicates reported), Google Sheet
connection (secret shown once), and settings (Place ID or pasted review link, owner alert number, delay, language, sending
on/off; sending cannot be turned on without a Place ID). No tokens or technical settings.

**Rules every action follows:** the server action checks the role first; the tenant id for owner actions always comes from the
session, never from the form; data-changing API routes also check the request's origin; CSV cells that start with `= + - @` are
neutralised. Staff accounts exist in the schema but have no screens yet.

**Not done:** staff-only view, team invites by an owner, email delivery, password-reset email.
