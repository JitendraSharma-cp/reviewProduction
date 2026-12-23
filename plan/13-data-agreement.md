# 13. Client data agreement (draft for a lawyer)

**This is a starting draft, not legal advice.** It records what the system does, so a lawyer can turn it into the contract. The
DPDP Act's dates and any cross-border rules were **not verified** (see `07-risks-and-compliance.md`). Have counsel review before it
is signed or any real customer data is stored.

## Roles

- The **client business** decides why and how its customers' details are used: the data fiduciary under India's DPDP Act.
- **CreatPix** processes them on the client's instructions, to send the feedback message and show the results: the processor.

## What the system stores for each client

| Data | Source | Used for | Kept |
|---|---|---|---|
| Customer name and WhatsApp number | the client's own system, sheet, file or form | sending one feedback message | until the client asks for deletion or ends the contract (retention period to be agreed) |
| Service or project name, event time, an id from the client's system | same | the message text, de-duplication | same |
| Message delivery status (sent, delivered, read, failed) | WhatsApp | showing the client what happened | same |
| Whether the review link was opened | our link | the client's dashboard | same. It does not show whether a review was posted. |
| Private feedback text, the customer's chosen topics and the AI summary | the customer, through our form | alerting the owner, the owner's follow-up | same, and sensitive: shown only to that client's own logins |
| STOP and opt-out requests | WhatsApp | never messaging that number again | kept, so the opt-out is honoured |
| The client's WhatsApp access token (if they use their own number) | the client | sending from their number | encrypted, deleted on request |
| Audit trail of changes | the system | accountability | kept |

## How it is protected (as built)

- Every record belongs to one client, enforced inside the database (forced row-level security), and tested as the application's own
  database role. One client's login cannot read another's rows.
- The super admin role is separate, requires 2-step verification, and every change it makes is written to a log that cannot be edited
  or deleted by the application.
- WhatsApp tokens are encrypted per client. Passwords are stored hashed. Links sent to customers are random, single-purpose and
  expire. The public form is rate limited and uses a bot check.
- Logs avoid phone numbers, message text and secrets. Error reports mask digits and email addresses.
- Backups are encrypted.

## Sub-processors (as designed, to be confirmed at launch)

Hosting and database (Vercel, Neon on the free build, then a paid host or AWS), WhatsApp (Meta), AI summaries (Google Gemini, only the
text the customer typed after phone numbers and addresses are masked), error reports (Sentry, optional). Each client should be told
which are in use and where their data is processed.

## Points to put in the contract

1. Client confirms it has the customers' permission to contact them on WhatsApp for feedback, and that the messages are about a service
   the customer used. The app does not show a consent screen; the **client** carries this duty (recorded per tenant).
2. We act only on the client's instructions, keep the data confidential, and delete or return it at the end of the contract or on request.
3. We tell the client without delay of a data breach that affects its data.
4. Customers can ask the client for deletion; the client can ask us to remove a number and its history. (A one-click delete is not built;
   it is done by a super admin today.)
5. The review request is the same for every customer. The client must not offer rewards for reviews and must not pick who is asked
   based on how they are expected to rate (Google's policy).
6. Not for medical or dental clients until a lawyer clears the professional advertising rules.
7. Retention periods for messages and private feedback, and where the data is stored, to be agreed per client.
