# 07. Risks and compliance

This is a planning note, not legal advice. Verify the policy pages named here before launch.

## Google reviews

- Google's contributed-content policy prohibits to "discourage or prohibit negative reviews, or selectively solicit positive reviews". Source: https://support.google.com/contributionpolicy/answer/7400114
- Many competitors route by rating (happy customers to Google, unhappy to a private form). That is selective solicitation.
- Our design sends the **same two equal buttons to every customer**, and `/r` sends everyone to the same Google page. No incentives, no pre-written review text, AI is used only on the private path.
- "Review Link Opened" is labelled honestly: it does not mean a review was posted.

## WhatsApp (Meta)

- Business-initiated messages need approved **templates**. Feedback templates can be "utility" only when tied to a specific past interaction. Generic requests are not approved as utility. Mixed or persuasive content is treated as **marketing** (higher cost).
- Unknown: whether a Google-review button tips the template into marketing. **Test by submitting the real template.** (The demo template is already approved for tenant #1; check its category.)
- Consent is required before messaging. We remove the checkbox but keep the rule (see [01-decisions.md](01-decisions.md)).
- Quality rating is per sending number. With a shared CreatPix number, complaints from one client's customers affect all clients. Plan per-tenant numbers.
- Unverified business accounts have low daily limits.

## Medical, dental and doctors

NMC and Dental Council advertising rules reportedly restrict soliciting and sharing patient reviews. Sources conflict and the official notices were not found. **Do not sell to dental or medical clients until a lawyer clears it.** A private-feedback-only mode may be acceptable, to be confirmed.

## Data protection (DPDP Act)

- Consent for processing personal data: handled by the client agreement (who collects it).
- Private feedback text can be sensitive. Define a retention period.
- Encrypt WhatsApp tokens at rest. Redact secrets in logs.

## Security

- Per-tenant webhook secrets, verified before any processing.
- Signed, unguessable customer links.
- Login on every dashboard route, 2-step verification for super admins, audit log.
- Tenant isolation tested explicitly (cross-tenant access must fail).
- Rate limits on public routes; consider Cloudflare Turnstile on the private form.
- Permanent Meta token lives only in the server's secrets, never in the repo.

## Operational risks

| Risk | Mitigation |
|---|---|
| One server is a single point of failure | PMS retries failed webhooks, RDS backups, uptime alert |
| Duplicate or replayed webhooks | Unique key on tenant and external id |
| WhatsApp send fails | pg-boss retries, failed-send view, owner alert |
| Overbuilding for imaginary clients | Keep v1 to the PMS; refine adapters with client #2 |
| Competitors | Reelo, Oyelo, Phorest and others already offer similar flows. Differentiators: policy-safe equal buttons, AI-summarised private path, agency/B2B focus. |
