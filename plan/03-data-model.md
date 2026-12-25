# 03. Data model (multi-tenant)

Rule: **every business table has `tenant_id`, every query filters by it, and the database enforces it** with PostgreSQL
row-level security (RLS). Application code is the first defence. RLS is the safety net that catches a forgotten filter.

## Draft tables

| Table | Purpose | Key columns |
|---|---|---|
| `tenants` | One row per client business | id, name, status (active/paused), created_at |
| `tenant_settings` | Behaviour per tenant | tenant_id, google_place_id, send_delay_seconds, language, consent_mode ("client_collects"), owner_alert_phone, sending_enabled, message wording |
| `tenant_whatsapp` | WhatsApp credentials per tenant | tenant_id, phone_number_id, access_token_enc, key_version, client_template, alert_template, template_category (last known), sender_mode (own / shared CreatPix / disabled) |
| `tenant_sources` | One row per way data comes in | tenant_id, type (webhook / sheet / csv / quick_add / poll), public_key, secret_hash, field_mapping (JSON), trigger_rule (JSON), enabled |
| `users` | Dashboard accounts (managed by Better Auth) | id, email, password hash, 2FA state |
| `memberships` | Who belongs to which tenant, and as what | user_id, tenant_id (null for super admin), role (super_admin / owner / staff) |
| `inbox_events` | Every inbound event, raw | tenant_id, source_id, external_id, raw_payload, status (received / processed / failed / duplicate / held), received_at. **Unique on (tenant_id, source_id, external_id).** |
| `customers` | People who receive the message | tenant_id, name, phone (digits, with country code), unique per tenant on phone |
| `review_requests` | One request per completed service | tenant_id, customer_id, inbox_event_id, service_label, status, run_at, link_token |
| `jobs` | Stage 0 job table | tenant_id, key (unique), type, payload, run_at, locked_until, attempts, status |
| `message_sends` | Every WhatsApp send and its status | tenant_id, request_id, send_key (**unique**, written before the call), template, template_category, provider_message_id, status (queued / sent / delivered / read / failed / unknown), error |
| `link_events` | Taps on the review button | tenant_id, request_id, opened_at (bot clicks filtered) |
| `escalations` | Private feedback | tenant_id, request_id, chips, note, ai_summary, urgency, suggested_reply, ai_source, owner_alert_status |
| `suppressions` | STOP list | tenant_id, phone, reason, created_at. Checked before **every** send. |
| `audit_log` | Who changed what | actor, tenant_id, action, before/after (secrets redacted), at |
| `secret_access_log` | Who or what decrypted which tenant's secret | tenant_id, field, actor, at |

## Isolation rules

1. **Two database roles.** Migrations run as the table owner. The application connects as a **non-owner role without `BYPASSRLS`**. Table owners and superusers skip RLS, so the app must never connect as one.
2. **`FORCE ROW LEVEL SECURITY`** on every tenant table. Each policy has both `USING` and `WITH CHECK`.
3. **Tenant context per transaction.** A `withTenant(id, fn)` helper opens a transaction and runs `set_config('app.tenant_id', id, true)` first. A plain `SET` can leak between clients on a pooled connection.
4. **Composite foreign keys** that include `tenant_id`, so a row can never point at another tenant's parent.
5. **Unique constraints are scoped per tenant.**
6. **Indexes on `tenant_id`** (policy columns).
7. **Views** use `security_invoker`. Materialized views and exports escape RLS, so avoid them or filter by hand.
8. **Staff access path.** Super admins use a separate, audited code path. The tenant role is never reused for it.
9. Pooled connections do not support some features (session advisory locks, LISTEN/NOTIFY). Use the **direct** connection for migrations and the worker.

## Isolation tests (run in CI, as the app role)

- Every table that has `tenant_id` also has RLS enabled **and forced**, with at least one policy (a query over `pg_class` / `pg_policy`).
- Seed two tenants. As tenant A, try to read, update and delete tenant B's rows through **every** repository function. Expect zero rows affected.
- A blocked `UPDATE` silently affects 0 rows, so assert on counts.
- Client dashboard API routes are tested with a client user token against another tenant's ids.

## Notes

- **Statuses** are generic: Received, Scheduled, Request Sent, Review Link Opened, Issue Escalated, Held, Failed. "Review Link Opened" only means the link was opened. Google does not tell us whether a review was posted.
- **Links** use an unguessable random token (128-bit), not a sequential id.
- **Secrets at rest:** each tenant's WhatsApp token is encrypted with AES-256-GCM (fresh 12-byte nonce; `tenant_id` and field name as associated data), with the data key wrapped by a master key. `key_version` lets us move to a managed key service without migrating data. Tokens are never shown again after saving.
- **Raw events are kept** so a bug can be fixed and the event replayed.
- **Retention:** decide how long private feedback text and customer phone numbers are kept. Provide per-tenant deletion.
- **Status webhooks** can arrive late or out of order. Keep the furthest-along status per message, and handle each update in a batch separately.

## As built (phase 2)

The tables above are in `lib/db/schema.ts` and `drizzle/0000_schema.sql`. Isolation is in `drizzle/0001_security.sql`.

- **Not created yet:** `users`, `memberships` and the Better Auth tables. They arrive with login in phase 7, because Better Auth writes its own schema. `audit_log.actor` is plain text until then.
- **`app_user`** is created without a password. `npm run db:setup-app-role` gives it one, saves `APP_DATABASE_URL` to `.env` and never prints the password.
- **Append-only:** `audit_log` and `secret_access_log` grant the application role SELECT and INSERT only.
- **`tenants`:** a tenant can read and edit its own row. Creating or deleting tenants is an owner-role action, not an application one.
- **Lookups before the tenant is known** use two `SECURITY DEFINER` functions, the only way past the policies: `resolve_source(public_key)` for webhooks and `resolve_link(token)` for customer links. They rely on the owner being able to read every row (true for Neon's owner role and for a CI superuser).
- **Built in phase 5:** `claim_due_jobs`, `resolve_message` and `resolve_phone` (see 02-architecture). **Still to come:** the audited super admin path (phase 7). Each is a narrow `SECURITY DEFINER` function, never the application role with more rights.
- **Tests:** `tests/isolation.test.ts` runs as `app_user` against a real database. Locally it skips without `APP_DATABASE_URL`; CI sets `REQUIRE_DB=1` and a Postgres service, so a missing database fails the build.

## As built (phase 7): people and roles

New tables: `users`, `sessions`, `accounts`, `verifications`, `two_factors`, `auth_rate_limits` (Better Auth, own tables, no hosted
service), plus `memberships` (one per user: `super_admin` with no tenant, or `owner` / `staff` of one tenant; a check
constraint enforces it) and `invites` (kind `invite` or `reset`, only the SHA-256 of the token is stored, expiry, `used_at`).

- **Per-business settings (migration 0011), all on `tenant_settings`:** `default_customer_name` (default "there"),
  `default_service_label`, `default_country` (default IN, migration 0014), `ai_enabled`,
  `gemini_key_enc` (+ `gemini_key_version`), `gemini_model`, `gemini_fallback_model`. The Gemini key is encrypted exactly like the
  WhatsApp token (AES-256-GCM, per-business key, field name bound in) and each read is written to `secret_access_log`. It lives on
  `tenant_settings` and not in `tenant_whatsapp`, so the owner role can set it without being given write access to the sender.
- **Auth tables have no row-level security.** They are not tenant data and only server code reads them. `app_user` can read and
  write them, `admin_user` cannot write them. Every page re-reads the user and the tenant on each request, so a paused business or a
  disabled member is locked out at once.
- **Third role, `admin_user`:** NOBYPASSRLS, with an explicit `admin_all` policy on each tenant table (`FOR ALL ... USING (true)`).
  It is the only role the super admin pages use, through `requireAdmin()`, and every admin change is audited as `admin:<userId>`.
  It cannot update or delete `audit_log` or `secret_access_log`, cannot delete tenants, and cannot write the login tables.
  `ADMIN_DATABASE_URL` is separate from `APP_DATABASE_URL`.
- **New definer functions:** `memberships_for_user(user_id)` (who is this user, and is the tenant active), `peek_invite(hash)` and
  `redeem_invite(hash, user_id)` (marks the token used once and creates the membership, atomically). They let a person who is not
  yet inside a tenant redeem a link without any role being able to read all invites.
- **Tests:** `tests/auth.test.ts` (invite to account to sign-in, one-time links, weak and breached passwords, sign-up disabled) and
  `tests/phase7.test.ts` (role attributes, what each role can and cannot do, settings and admin actions, dashboard queries).
