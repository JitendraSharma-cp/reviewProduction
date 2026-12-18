# 09. Market research summary

Web research done 2026-12-18 across restaurants, hotels, salons/spa/gym/clinics, and general billing/CRM tools in India.
Evidence is mostly vendor pages and third-party blogs. Anything not confirmed is marked unknown. Re-verify before relying on any single item.

## Do they give a webhook directly?

**Mostly no.** Only some products have self-serve webhooks.

| Access | Products |
|---|---|
| **Self-serve webhooks** | Razorpay, Cashfree, PayU, Instamojo, Zoho Books/Invoice/Billing/CRM, LeadSquared, Kylas, Bitrix24, Freshsales, HubSpot (paid tier), Cloudbeds (hotels, few users in India) |
| **Contact / partner / paid** | Zenoti (webhooks via account manager, paid API package), Vagaro (sources disagree), Restroworks/Posist (sales or partner onboarding, about 6-10 weeks, one-time fee), Petpooja (API built for inbound aggregator orders, access via support), Djubo (email their API team), Oracle MICROS/OPERA (partner program, paid, polling/streaming), Phorest, Mindbody, Booksy (partner-gated) |
| **No public API/webhook found** | Vyapar, Marg, Fresha (third-party source only), Salonist, MioSalon, Zylu, SalonBoost, DINGG, Practo Ray, Indian dental and gym tools, eZee and Hotelogix (no public webhook docs found; login-walled pages) |
| **Not researched / unknown** | DotPe, Torqus (inResto), Thrive's API, Busy, myBillBook, Khatabook, Gofrugal API, Dine360, Hexa |

Takeaway: do not wait for POS vendors. Use payment-layer triggers, CSV, the Sheet script, QR and polling as fallbacks.

## Does the feature already exist?

| Product | What it does | Evidence |
|---|---|---|
| Reelo (restaurant CRM) | WhatsApp feedback after billing, happy guests prompted to Google, negative feedback alerts the manager, 35+ POS links | Vendor page |
| Ratinova | QR only. 4-5 stars to Google, 1-3 to a private form. Explicit gating. | Vendor page |
| PosBytz | WhatsApp link after each transaction, rating-based routing | Vendor marketing |
| Petpooja | SMS/QR/app feedback with POS alert on negative. No WhatsApp or Google step found. | Vendor page |
| Phorest (salons) | Review request about 90 minutes after payment, rating decides Google link | Help-center snippets |
| DINGG (salons) | Rating request, Google link, low-rating alert | Marketing page |
| Mindbody, Square | Post-visit review request and private feedback | Mixed |
| Cloudbeds, KePSLA, TrustYou, Birdeye, Reviewflowz | Hotel/general post-stay review and survey tools | Vendor pages |
| Birdeye, Podium | Say they do **not** gate | Vendor blogs |
| Zoho, Tally, Razorpay | Nothing | n/a |

**Not found anywhere:** one WhatsApp message with two equal buttons plus an AI-summarised private note to the owner.
Absence in search is weak evidence. Check Reelo's live product and Phorest's flow in a demo before claiming uniqueness.

## Segments

- **Restaurants:** most crowded (Reelo, Petpooja, PosBytz) and hard to integrate with.
- **Salons and hotels:** more room. Indian salon tools and the big Indian hotel PMS products show no strong Google-plus-private flow. Zenoti and Cloudbeds are exceptions.
- **Agencies and B2B on Zoho/Razorpay:** lowest friction (self-serve webhooks), and no competitor found targeting them. This matches the PMS use case.
- **Dental/medical:** hold until a lawyer clears the NMC/Dental Council rules.

## Policy findings

See [07-risks-and-compliance.md](07-risks-and-compliance.md).

## Not verified

Whether eZee or Hotelogix expose outbound webhooks; Reelo's API credentials and webhooks; Zenoti's feedback payload; Vagaro's real access gate;
several competitor sites returned errors; DotPe, Torqus, Thrive, Busy, myBillBook, Khatabook; any India market-share numbers.
