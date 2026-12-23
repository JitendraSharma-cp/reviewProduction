# 04. Connectors: every way data gets in

Every source is converted into **one standard event**. Everything after that is identical for all tenants.

```
{ tenant, source, externalId, customerName, phone, serviceLabel, occurredAt }
```

A tenant can have **several sources at once** (for example a webhook from their CRM plus quick-add for walk-ins).

## Coverage: what each kind of client does

| Client has | Connector | What the client does | Stage |
|---|---|---|---|
| **A system that can send webhooks** (CreatPix PMS, Zoho, Razorpay, Cashfree, most modern CRMs and dashboards) | **Webhook**: URL `/api/w/<sourceKey>` with its own secret, a **field mapping** and a **trigger rule** | Pastes our URL and secret, sends a sample payload | **0** |
| **A system that can call an HTTP URL but not send webhooks** | The same endpoint | Calls us when a bill closes | **0** |
| **Automation tools** (Zapier, Make, n8n on their side) | The same webhook | Nothing extra | **0** |
| **Google Sheet** | **Sheet script**: an Apps Script that posts to the webhook when a status cell becomes Done or Paid | Pastes a script once (setup guide provided) | **0** |
| **Excel or CSV** | **Import** in the client dashboard: upload, map columns, preview, confirm | Uploads a file | **0** |
| **Nothing at all** | The **client dashboard**: **Quick add** (name, phone, service, one button) and a **QR / link form** for customers | Staff use the dashboard, or put a QR on the bill or table | **0** |
| **An API but no webhook** | **Polling adapter**: the worker asks their API every few minutes using a read-only token | Gives us a token | **1** |
| **Payment gateways** (Razorpay, Cashfree, PayU, Zoho Books) | Ready-made mapping presets | Adds our webhook | **1** |
| **Partner-only POS** (Petpooja, Restroworks and similar) | Meanwhile: QR, quick-add or a daily CSV export. A direct adapter only when the vendor grants access. | Same as "nothing at all" | Later, per vendor |
| **A daily report by email** | A mailbox that parses attachments | Schedules the export | Later |
| **Software on the billing PC reading the POS database** | **Avoid.** Fragile, may breach vendor terms. | | Never by default |

## "Nothing at all": the client dashboard is the product

Clients with no system manage everything in their own dashboard (see [05-dashboards.md](05-dashboards.md)):

- **Quick add:** staff type name, WhatsApp number (country code), and service. Press once. The request is scheduled with the tenant's delay.
- **Import:** upload an Excel or CSV file of recent customers, review the preview, confirm. Imported rows follow the same delay and suppression rules.
- **QR / link form:** a printable QR code per business. The customer enters their own name and number. Abuse controls: Cloudflare Turnstile or similar, a rate limit per IP and per tenant, and one request per phone number per cooldown period.
- **Customer list:** see every request and its status, and every private complaint.

## Field mapping and trigger rule

Stored per source as JSON:

```json
{
  "mapping": {
    "externalId": "data.invoice.id",
    "customerName": "data.customer.name",
    "phone": "data.customer.whatsapp",
    "serviceLabel": "data.project_name",
    "occurredAt": "timestamp"
  },
  "trigger": { "path": "event", "matches": "invoice.paid" },
  "defaultCountry": "IN"
}
```

- A `trigger` stops unrelated events (for example "invoice.created") from sending.
- **Phone rules:** accept `+` or `00` prefixes for any country, 11-15 digits as already having a country code, exactly 10 digits as India, and India (`91`) numbers must be exactly 12 digits. A bare 10-digit number from another country cannot be told apart from India. The demo already has this logic (`lib/phone.ts` in `projectGoogleReview`).
- Super admin sets up mappings using a **sample payload** in version 1. A client-facing mapping wizard comes later.

## Webhook receiver requirements

1. Verify the per-source secret (header) **before** doing anything else. Constant-time comparison. Meta's own webhooks use `X-Hub-Signature-256` (HMAC-SHA256 over the **raw** body with the app secret).
2. Save the **raw event** first (`inbox_events`), return 200 quickly, process afterwards.
3. **Ignore duplicates** (unique on tenant, source, event id). Senders retry. Meta retries on a non-200 for up to about 7 days (UNVERIFIED across sources).
4. Reject malformed payloads clearly, and keep them with status `failed`.
5. Per-source rate limiting.
6. A **replay** button in the super admin dashboard.
7. A **held** state for events that are valid but not allowed to send (for example a tenant paused, or a safety allow-list in a pilot). The demo's `PMS_ALLOWED_PHONES` switch becomes a per-tenant "pilot allow-list".
8. Reply codes: `200` received (including duplicates and held), `401` wrong secret, `422` unusable name or number.

## One gap no connector can fix

If a customer has **no phone number** in the client's data (common for dine-in), we cannot send a WhatsApp message. The
QR form and quick-add exist to cover that gap.

## Why most clients will not offer a webhook directly

Most Indian POS and PMS products do not give self-serve webhooks: access is partner-only, paid, or by contacting the vendor.
See [09-market-research.md](09-market-research.md). Hence the Sheet script, import, quick-add, QR form and polling connectors,
and the payment-layer option (Razorpay, Cashfree and Zoho have self-serve webhooks).

## What we need from sir for the PMS (tenant #1)

See [08-open-questions.md](08-open-questions.md).

## As built (phase 3): the webhook

`POST /api/w/<public_key>`, code in `lib/intake/`, tests in `tests/intake*.test.ts`.

| Step | What happens |
|---|---|
| Find the source | `resolve_source(key)`. Unknown, switched off, wrong type or a paused tenant all answer **404**, so the reply reveals nothing. |
| Check the secret | `x-webhook-secret` header or `Authorization: Bearer`. Never the URL. Only a SHA-256 hash is stored. A source with no hash accepts nothing. Wrong: **401**. |
| Read the body | At most 256 KB (**413**). Not JSON: **400**. |
| Save the raw event | Its own committed transaction, unique on (tenant, source, event id). The event id comes from the mapping, the usual names, or a hash of the body when the sender gives none. |
| Process | Trigger rule, then a name and a readable number (**422** if not, still stored), then the STOP list, then the customer upsert on phone, then the request. |
| Answer | **200** for accepted, held, duplicate and ignored: do not retry. **500** if something broke on our side: the stored event is finished when the sender retries. |

- **Held, not sent:** a tenant has `sending_enabled = false` until someone turns it on, and until then every request is stored as `held`. This is the production version of the demo's allow-list.
- **Retries:** a stored event that is `received` or `failed` is processed again on the next delivery. One request per event is enforced by a unique index, so repeating is safe.
- **Replay:** `replayEvent()` reprocesses a stored event with the current mapping. The dashboard button comes in phase 7.
- **Field mapping:** `{ "externalId": "ref", "name": "guest.who", "phone": "guest.mobile" }`. Fields left out are found by the usual names, and wrappers such as `data` and `payload` are looked inside.
- **Trigger rule:** `{}` (paid, delivered, completed and similar, or no label at all), `{"acceptAll":true}`, `{"anyOf":["invoice.paid"]}`, or `{"path":"data.state","anyOf":["Paid"]}`.
- **Not built yet:** rate limiting per source, a secret rotation screen, and scheduling the send (phase 5). Phase 3 stops at a `scheduled` or `held` request.

