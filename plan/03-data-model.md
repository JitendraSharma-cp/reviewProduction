# 03. Data model (multi-tenant)

Rule: **every business table has `tenant_id`, and every query filters by it.** As a safety net, enable PostgreSQL
row-level security. Add tests that try to read another tenant's data and must fail.

## Draft tables

| Table | Purpose | Key columns |
|---|---|---|
| `tenants` | One row per client business | id, name, status (active/paused), created_at |
| `tenant_settings` | Behaviour per tenant | tenant_id, google_place_id, send_delay_minutes, language, consent_mode ("client_collects"), alert_recipients, message wording |
| `tenant_whatsapp` | WhatsApp credentials per tenant | tenant_id, phone_number_id, access_token (**encrypted**), client_template, alert_template, sender_mode (own / shared CreatPix / disabled) |
| `tenant_sources` | Inbound connectors per tenant | tenant_id, type (webhook/csv/sheet/poll), webhook_key, webhook_secret (**hashed or encrypted**), field_mapping (JSON) |
| `users` | Dashboard users | id, email, password hash or SSO id, role (super_admin / tenant_user), tenant_id (null for super admin), 2FA |
| `customers` | People who receive the message | tenant_id, external_id, name, phone, stop_requested (bool) |
| `events` | Every inbound event, raw | tenant_id, source_id, external_id, raw_payload, status (received/processed/failed/duplicate), received_at. Unique on (tenant_id, external_id). |
| `deliveries` | One review request per completed service | tenant_id, customer_id, event_id, service_label, status, scheduled_for, link_token |
| `messages` | Every WhatsApp send and its status | tenant_id, delivery_id, direction, template, provider_message_id, status (sent/delivered/read/failed), error |
| `link_events` | Taps on the review button | tenant_id, delivery_id, opened_at (bot clicks filtered) |
| `escalations` | Private feedback | tenant_id, delivery_id, chips, note, ai_summary, urgency, suggested_reply, ai_source, owner_alert_status |
| `audit_log` | Who changed what in admin | actor, tenant_id, action, before/after (secrets redacted), at |

## Notes

- **Statuses** carry over from the demo: Pending, Paid, WhatsApp Link Sent, Review Link Opened, Issue Escalated. Renamed for the generic product (for example "Completed", "Request Sent").
  "Review Link Opened" only means the link was opened. Google does not tell us whether a review was posted.
- **Links** use an unguessable token (random 128-bit), not a sequential project id.
- **Secrets at rest:** WhatsApp tokens are encrypted with a master key held in the server's secrets, never shown again after saving.
- **Raw events are kept** so a bug can be fixed and the event replayed.
- **STOP handling:** a stop reply sets `customers.stop_requested`, and the send job checks it before every message.
- **Retention:** define how long private feedback text is kept (decide with sir).
