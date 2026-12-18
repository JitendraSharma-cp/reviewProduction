# 04. Connectors: how data gets in

Every source is converted into **one standard event**. Everything after that is identical for all tenants.

```
{ tenant, externalId, customerName, phone, serviceLabel, occurredAt }
```

## Connectors

| Connector | How it works | Version 1? |
|---|---|---|
| **Webhook** | Per-tenant URL `/w/<tenantKey>` with its own secret. A field mapping (their field names to ours) is stored per tenant. Works for the PMS, Zoho, Razorpay, any system that can send a webhook. | **Yes**, the main one |
| **CSV upload** | Admin uploads a file, each row becomes an event. Works for any client with no integration. | **Yes** (about 1 day) |
| **Google Sheet** | Client pastes our small script into their sheet. It posts to the tenant's webhook URL when a row is marked done. Same receiver as the webhook, no separate server code. | **Yes**, small extra (script and setup guide) |
| **API polling** | A worker checks a client's API every few minutes for new completed orders | Later |
| **QR / form capture** | The customer enters their own name and number | Later |
| **Native adapters** (Zoho, Razorpay) | Pre-built field mappings for common tools | Later |
| **Custom adapter** | Code written for one unusual system | Only when needed |

## Webhook receiver requirements

1. Verify the signature or shared secret before doing anything else.
2. Save the **raw event** first, then return 200 quickly. Process through the job queue.
3. **Ignore duplicates** (unique on tenant and external id). Sources often retry.
4. Reject malformed payloads with a clear error and keep them in `events` with status failed.
5. Per-tenant rate limiting.
6. Provide a **replay** action in the admin dashboard.

## What we need from sir for the PMS (tenant #1)

See [08-open-questions.md](08-open-questions.md).

## Why most clients will not offer a webhook directly

Research found that most POS and PMS products in India do not give self-serve webhooks: access is partner-only,
paid, or by contacting the vendor. See [09-market-research.md](09-market-research.md). Hence the CSV, Sheet and polling
connectors, and the payment-layer option (Razorpay, Cashfree and Zoho have self-serve webhooks).
