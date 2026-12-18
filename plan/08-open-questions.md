# 08. Open questions

## For sir (PMS, tenant #1)

1. Which event triggers the flow: invoice paid, project delivered, something else? Webhook or API polling?
2. A **sample JSON payload**: client id, name, WhatsApp number, service/project name, invoice or project id, event time.
3. How is the webhook secured: signature header, shared secret, IP allowlist?
4. Does the PMS retry failed webhooks? Can it send the same event twice?
5. Is there a staging PMS, or a way to fire a test event?
6. Can we write results back to the PMS via API (link sent, review opened, escalated)?
7. Where does the PMS store consent, and who owns it?
8. Is this only for CreatPix's own clients (one Google review page), or will the PMS serve multiple businesses?
9. What does `pms.creatpix.com` run on today (server, database)? Can we share it?
10. Can the dashboard reuse the PMS login?
11. How long should private feedback text be kept?

## For AWS / infrastructure

12. Who owns the AWS account and who approves access?
13. Which domain and name for the dashboard (`reviews.creatpix.com` or another)? Check the spelling when registering.
14. Which region (recommended: ap-south-1, Mumbai)?

## For WhatsApp / Meta

15. Confirm the demo number is a **live** business number, not Meta's test number (a test number can only message an allow-list).
16. Confirm both templates (client two-button, founder alert) show **Approved** in WhatsApp Manager, and note their category (utility or marketing).
17. Business verification is done for CreatPix. Plan the process for verifying later clients' numbers.

## For us

18. ORM choice: Drizzle (recommended) or Prisma.
19. Auth: Auth.js with email/password, Google sign-in restricted to `@creatpix.com`, or PMS SSO.
20. Name of the product and dashboard domain.
21. Pilot clients: 5-10 real prospects to ask which POS/CRM they use and whether they already message guests.
