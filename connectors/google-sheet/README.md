# Google Sheet connector

Sends a row to the feedback platform when its **Status** turns to Paid, Done, Delivered, Completed or Received.
One-way: the platform never edits your sheet. The script writes only two columns of its own.

## Set up (about 5 minutes)

1. **Columns.** Row 1 needs these headers (names are matched ignoring case; alternatives in `CONFIG.columns`):
   - `Client Name`, `WhatsApp Number`, `Status` (if there is no Status column, step 4 adds one with a dropdown)
   - `Service` (optional), `Request ID` and `Feedback Status` (the script fills both)
2. In the sheet: **Extensions > Apps Script**. Paste `Code.gs`, save.
3. **Project Settings > Script Properties**: add
   - `WEBHOOK_URL` = your webhook URL from the dashboard (`https://<host>/api/w/<key>`)
   - `WEBHOOK_SECRET` = the secret shown once when the source was created
4. Reload the sheet. Use the new **Feedback > Set up (run once)** menu and approve the permissions.
5. Test with your own number: add a row, set Status to `Paid`. `Feedback Status` shows `Sent <time>`.

## What it does

- Each row gets a **Request ID** (a random UUID). The platform ignores a repeated ID, so editing a row again never messages the customer twice.
- A row already marked `Sent …` is skipped. **Feedback > Send selected rows** sends the selected rows anyway, for retries.
- `Feedback Status` tells you what happened:

| Shows | Meaning |
|---|---|
| `Sent 23 Dec 2026 14:05` | Accepted (it may still be held until sending is switched on for your account) |
| `Failed: wrong secret` / `wrong webhook URL` | Fix the two Script Properties |
| `Failed: check the name and WhatsApp number` | Include the country code, e.g. `919876543210` or `+44 7700 900123` |
| `Retry later: …` | Network or server problem. Use **Send selected rows**. |

## Notes

- Phone numbers: always with the country code, any country (`919876543210` or `+44 7700 900123`). A number without one is refused, not guessed.
- The secret sits in Script Properties, which only editors of the script can read. Anyone with edit access to the script can see it, so do not share edit access widely.
- Edits made by other scripts or imports do not fire the trigger. Use the menu for those.
