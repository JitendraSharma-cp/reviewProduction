# 14. The customer flow, and the WhatsApp templates it needs

## Getting a customer in

| Where the business keeps customers | How they arrive | When the message goes |
|---|---|---|
| Their own or a third-party CRM or POS that can call a URL | Webhook `/api/w/<key>` | A paid, completed or delivered event: after the business's wait. An unpaid, pending or cancelled one: ignored until a paid one arrives. **No status at all: treated as paid.** |
| Google Sheet | Apps Script, `connectors/google-sheet` | Same rules, from the sheet's status column. |
| A CSV or Excel export | **Import file** in the dashboard | Nothing goes by itself. The owner presses **Start sending** and messages leave one by one, with the gap they chose (30 s to 5 min). Rows marked unpaid wait for **Mark paid**. |
| A register or nothing at all | **Add customer** in the dashboard | Saved as **Waiting for payment** by default. **Mark paid** sends it. |

Only a WhatsApp number is required. A missing name or service uses the business's stand-in. The services offered on
**Add customer** are the business's own list (Settings, Your business).

The gap between imported messages is only as exact as the job tick, which runs once a minute.

## After the message

1. The customer gets the review message with two buttons: **Write a Google review** (`/r/<token>`) and **Tell us
   privately** (`/p/<token>`). The dashboard shows the exact date and time each was opened.
2. Google: the flow ends here. Google does not tell anyone whether a review was written.
3. Private form: one text box, with up to three one-tap messages above it. The messages are the business's own; if it
   set none, the ones its AI service wrote for its kind of business; if there are none of those, the standard ones. A link to
   the Google review sits below the form and can be switched off. Every text, the colour and the thank-you message can
   be changed (Settings, Private form; super admin: the business's Private form tab).
4. On submit the text is summarised, the owner is alerted on WhatsApp, and an apology is sent to the customer by itself
   (can be switched off). The AI's wording is used only when it asks for nothing and offers nothing (no links, numbers,
   money, discounts or free items); otherwise a fixed apology is sent.
5. When the owner marks it **resolved**, a last message asks for a Google review, with one button.

## Templates (each business, in its own WhatsApp account)

WhatsApp allows a business to write first only with a template Meta has approved. Enter each template's name on the
business's page (super admin) or with `npm run tenant:whatsapp`. A variable may not contain line breaks, and a template
may not begin or end with one.

| Template | Body (suggested) | Variables, in order | Buttons |
|---|---|---|---|
| Review request | `Hi {{1}}, thank you for choosing {{2}}. How was your visit?` | customer name, service | two URL buttons: `https://<host>/r/{{1}}` then `https://<host>/p/{{1}}` |
| Owner alert | `New private feedback from {{1}} about {{2}}. Urgency: {{3}}. Summary: {{4}} Suggested reply: {{5}} Please check your dashboard.` | customer, service, urgency, summary, suggested reply | none |
| Auto-reply (apology) | `Hi {{1}}, this is {{2}}. {{3}} Thank you for telling us.` | customer name, business name, apology | none |
| Resolved | `Hi {{1}}, the issue you told {{2}} about has been resolved. If you have a moment, please share your experience on Google.` | customer name, business name | one URL button: `https://<host>/r/{{1}}` |

Without the last two templates nothing is sent: the dashboard says why, and the owner can reply from their own WhatsApp
with one click.

**Not verified with Meta:** none of these has been submitted. The apology template puts free text in `{{3}}`, which Meta
may refuse or classify as marketing. If so, use a fixed apology in the template with only `{{1}}` and `{{2}}`, and the code
must then stop sending the third variable.

## Google's review rules

Everyone gets the same two buttons and everyone who opens the private form sees the same Google link, so nobody is
filtered. Google also forbids asking selectively for positive reviews, and the default line under the private form,
"Found our service amazing? Rate us on Google.", is worded for happy customers. A neutral line such as "You can also
review us on Google." is safer. The business can change it or switch the card off.
