# 08. Open questions

## For sir (PMS, tenant #1)

1. Which event triggers the flow: invoice paid, project delivered, something else? Webhook or API polling?
2. A **sample JSON payload**: unique event or invoice id, client name, WhatsApp number with country code, service or project name, event time.
3. How is the webhook secured: a custom header (`x-webhook-secret`), a signature, an IP allow-list?
4. Does the PMS retry failed webhooks? Can it send the same event twice?
5. Is there a staging PMS, or a way to fire a test event using a test number?
6. Can we write results back to the PMS via an API (request sent, review link opened, escalated)?
7. Where does the PMS store consent, and who owns it?
8. Is this only for CreatPix's own clients (one Google review page), or will the PMS serve several businesses?
9. How long should private feedback text and phone numbers be kept?
10. Who owns the company accounts we will use (hosting, database, Meta, email)?

## For accounts and domains

11. Which domain and name for the dashboard (`reviews.creatpix.com` or another)? Check the spelling when registering.
12. Which email address owns the hosting and database accounts?
13. Is the `reviewProduction` GitHub repository private, and should the hosting project connect to that account?

## For WhatsApp / Meta

14. Confirm the demo number is a **live** business number, not Meta's test number.
15. Confirm both templates (client two-button, founder alert) show **Approved** in WhatsApp Manager, and note their **category** (utility or marketing).
16. Submit the new transactional template and note the category Meta assigns.
17. Pull the **India rate card CSV** and calculate the cost per request for clients.
18. Start **Tech Provider** business verification and App Review for per-client numbers. Who owns that Meta business account?

## For us

19. Confirm the **free pilot** uses fake and test numbers only, and agree the gate to Stage 1 ("a real customer's number is about to be stored").
20. Verify **Better Auth**: password reset and session revocation, and whether TOTP and the organization plugin fit our roles.
21. Read **cron-job.org's Terms of Service** for commercial-use wording. Its FAQ (checked 2026-12-22) confirms it is free, every minute, 30-second timeout, auto-disable after more than 25 failures, but does not mention commercial use.
22. Check the free **Gemini** data-use terms, or decide on a paid key at Stage 1.
23. Decide the **default send delay** (for example 2 hours after "paid") and per-tenant limits for owners.
24. Product name and domain.
25. Pilot prospects: 5-10 salons, restaurants or agencies. Ask which software they use, whether they get review alerts, and whether they message customers on WhatsApp.
26. Legal: DPDP processor agreement, TRAI/DLT, medical and dental advertising rules. Ask a lawyer.
