# 07. Risks and compliance

This is a planning note, not legal advice. Verify the policy pages named here before launch. Items marked UNVERIFIED were
not confirmed on the vendor's or regulator's own page.

## Google reviews

- Google's contributed-content policy prohibits to "discourage or prohibit negative reviews, or selectively solicit positive reviews". Source: https://support.google.com/contributionpolicy/answer/7400114
- Many competitors route by rating (happy customers to Google, unhappy to a private form). That is selective solicitation.
- Our design sends the **same two equal buttons to every customer**, and `/r` sends everyone to the same Google page. No incentives, no pre-written review text, AI is used only on the private path.
- "Review Link Opened" is labelled honestly: it does not mean a review was posted.

## WhatsApp (Meta)

### Category and cost
- Billing is **per delivered template message** since 1 July 2025. The rate depends on the category and the recipient's country. Undelivered messages are not charged.
- Meta says a general survey or request for feedback **will not be approved as utility**. A request tied to a specific order or interaction can be utility. Any promotional content makes it marketing, and mixed or unclear content is treated as marketing.
- Meta's docs say nothing about Google-review links. Our wording is purely transactional ("Your visit on {date}, bill {no.}, is complete. Tell us how it went."), with the two buttons, and **no offers or "rate us 5 stars"**. **We cannot promise utility.** Meta assigns the category and can reclassify.
- Budget as if marketing may apply. Third-party sources put India marketing at about 7 times utility (UNVERIFIED). **Pull Meta's India rate card CSV before quoting clients.**
- Record the template category on every send, and alert when it changes.

### Limits and quality
- The send limit counts **unique recipients per rolling 24 hours** outside service windows. New portfolios start at **250**. Verification or sustained quality raises it (2,000, then 10k, 100k, unlimited).
- Since October 2025 the limit is per **business portfolio**, shared by all numbers in it.
- Blocks and reports lower quality. A template at the lowest quality is paused for 3 hours, then 6 hours, then disabled.
- Default throughput is 80 messages per second per number.
- **One shared number for many clients is risky:** every client's complaints hit the same rating, and all clients share one limit. Plan per-client numbers.

### Multi-tenant numbers
- **Embedded Signup** lets each client connect their own number and WhatsApp account, and pay Meta directly. It needs us to be a **Tech Provider**: business verification plus App Review for two permissions.
- Before verification, only 10 new client accounts can be onboarded per rolling 7 days. After verification the cap is 200.
- Embedded Signup version 4 is required (older versions were deprecated in October 2026).
- Each onboarded client gets its own token. Store one **encrypted** token per tenant.

### Consent and opt-out
- Meta requires opt-in that names the business. We drop the checkbox in the UI but keep a tenant setting and the client agreement (see [01-decisions.md](01-decisions.md)).
- Meta policy: you must respect all requests to block, discontinue, or opt out. Keep the `suppressions` table and check it before every send. Meta mentions no STOP keyword, and gives no transactional exemption.
- The 24-hour customer service window only allows free-form replies. Our post-payment message is business-initiated, so it uses a template and is always chargeable.

### Webhooks
- Statuses (sent, delivered, read, failed) can arrive late and out of order. Keep the furthest-along status.
- Deliveries may be batched, up to 1,000 updates. Handle each separately.
- Verify `X-Hub-Signature-256` on the raw body. Meta retries on a non-200 and may send duplicates. Dedupe on message id plus status.

## Medical, dental and doctors

NMC and Dental Council advertising rules reportedly restrict soliciting and sharing patient reviews. Sources conflict and the
official notices were not found. **Do not sell to dental or medical clients until a lawyer clears it.** A private-feedback-only
mode may be acceptable, to be confirmed.

## Data protection (DPDP Act)

- Roles: each **client business is the data fiduciary** and CreatPix is the **processor**. Plan a short data processing agreement, consent records, and deletion on request.
- The DPDP Rules were notified in November 2025. Core fiduciary duties (notice, consent, breach reporting) apply from about **12-13 May 2027** (dates differ across sources, UNVERIFIED).
- No blanket rule requires storing this data in India. Cross-border transfer restrictions depend on a government list not yet notified (UNVERIFIED). **A lawyer should confirm**, and some client contracts may ask for India storage anyway.
- TRAI/DLT: unclear whether WhatsApp is covered (UNVERIFIED). Ask counsel.
- Private feedback can be sensitive. Define retention and per-tenant deletion.
- **Free-tier rule:** no real customer phone numbers or feedback text on free tiers. Free database plans keep only hours of restore history, and the free Gemini tier may use content to improve Google products (check the terms).
- Encrypt WhatsApp tokens at rest. Redact secrets in logs.

## Security

- Per-source webhook secrets, verified before any processing.
- Signed, unguessable customer links.
- Login on every dashboard route (server-checked), 2FA for super admins, audit log.
- **Tenant isolation tested explicitly** (cross-tenant access must fail), as the non-owner database role. This matters more now that clients log in directly.
- Rate limits on public routes. Cloudflare Turnstile or similar on the QR form and private form.
- The QR form lets a customer type a number, so it could be abused to message third parties. Controls: rate limit per IP and tenant, one request per phone per cooldown, Turnstile, and owner visibility of every request.
- The permanent Meta token lives only in the host's secrets and encrypted in the database, never in the repo.

## Operational risks

| Risk | Mitigation |
|---|---|
| The free cron trigger misses ticks or is disabled | Three triggers, health banner, uptime alert. Sends are only late, never lost. Replaced by pg-boss at Stage 1. |
| cron-job.org **disables a job automatically after more than 25 consecutive failures** and gives no punctuality guarantee (its FAQ, verified 2026-12-22). Fair use applies, and commercial use is not stated on its FAQ (Terms of Service not read). | The uptime alert, a second trigger, and a tick that never returns an error for "nothing to do". Re-enable the job if it is switched off. |
| GitHub scheduled workflows are disabled after 60 days without activity in a public repo | Treat as a backup trigger only |
| Vercel Hobby is non-commercial | Build and demo only. Move to paid hosting at Stage 1. |
| Free Render web services sleep after 15 minutes | Do not use them for webhooks |
| One tenant sees another's data | Forced RLS, non-owner role, isolation tests in CI |
| Duplicate or replayed webhooks | Unique key on tenant, source and external id |
| Duplicate WhatsApp sends | `message_sends` unique key written before the call |
| WhatsApp send fails | Retries with backoff, failed-send view, owner alert |
| Meta reclassifies the template to marketing | Track category per send, alert, budget for it |
| Shared number quality drops | Per-client numbers, stop sending to complainers, suppression list |
| Overbuilding for imaginary clients | Keep v1 to the PMS plus the listed connectors. Refine with client #2. |
| Competitors | Reelo, Oyelo, Phorest and others offer similar flows. Differentiators: policy-safe equal buttons, AI-summarised private path, agency and B2B focus. |
| Backups untested | Monthly restore drill into a scratch database |

## Gemini free tier (added in phase 6)

Private feedback can contain personal details. Google's free Gemini tier may allow submitted content to be used to improve its
products (check the current terms; this was not verified). Before real customers' text goes through a free key, either use a paid
key (whose terms exclude training) or leave `GEMINI_API_KEY` empty so the rule-based summary is used. Phone numbers and email
addresses are removed from the note before it is sent, but names and free text can remain.
