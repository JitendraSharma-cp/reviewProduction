import "dotenv/config";

// Pretends to be the PMS: sends a set of events to the webhook and checks how each one is answered.
//
//   npm run fake-pms                                   against http://localhost:3000
//   npm run fake-pms -- --base https://your-app.vercel.app --phone 919000000001
//
// Needs DEV_WEBHOOK_KEY and DEV_WEBHOOK_SECRET in .env (`npm run tenant:create -- --name ... --save-dev`).

const args = process.argv.slice(2);
const option = (name: string, fallback: string) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};

const base = option("base", "http://localhost:3000").replace(/\/$/, "");
const phone = option("phone", "919000000001");
const key = process.env.DEV_WEBHOOK_KEY;
const secret = process.env.DEV_WEBHOOK_SECRET;
if (!key || !secret) {
  console.error("DEV_WEBHOOK_KEY / DEV_WEBHOOK_SECRET are missing from .env. Run: npm run tenant:create -- --name \"...\" --save-dev");
  process.exit(1);
}

const run = Date.now();
const paid = (n: number, extra: Record<string, unknown> = {}) => ({
  event: "invoice.paid",
  event_id: `INV-${run}-${n}`,
  client_name: "Ananya Desai",
  whatsapp_number: phone,
  project_name: "Custom Shopify Store",
  timestamp: new Date().toISOString(),
  ...extra,
});

interface Scenario {
  name: string;
  body: unknown;
  expect: number;
  status?: string;
  headers?: Record<string, string>;
  raw?: string;
}

const scenarios: Scenario[] = [
  { name: "paid invoice", body: paid(1), expect: 200 },
  { name: "the same event again", body: paid(1), expect: 200, status: "duplicate" },
  { name: "invoice created (not paid)", body: paid(2, { event: "invoice.created" }), expect: 200, status: "ignored" },
  { name: "nested payload, camelCase names", body: { data: { invoiceId: `INV-${run}-3`, status: "Paid", client: { name: "Rohan Mehta", phone: phone.slice(2) }, projectName: "Brand Website" } }, expect: 200 },
  { name: "no client name", body: paid(4, { client_name: "" }), expect: 422 },
  { name: "unreadable phone number", body: paid(5, { whatsapp_number: "12" }), expect: 422 },
  { name: "wrong secret", body: paid(6), expect: 401, headers: { "x-webhook-secret": "wrong" } },
  { name: "not JSON", body: null, raw: "{not json", expect: 400 },
];

async function main() {
  let failed = 0;
  for (const s of scenarios) {
    const response = await fetch(`${base}/api/w/${key}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-webhook-secret": secret!, ...s.headers },
      body: s.raw ?? JSON.stringify(s.body),
    });
    const text = await response.text();
    let status = "";
    try {
      status = (JSON.parse(text) as { status?: string }).status ?? "";
    } catch {
      /* not JSON */
    }
    const ok = response.status === s.expect && (!s.status || status === s.status);
    if (!ok) failed++;
    console.log(`${ok ? "ok  " : "FAIL"} ${String(response.status)} ${status.padEnd(9)} ${s.name}${ok ? "" : `   (wanted ${s.expect}${s.status ? ` ${s.status}` : ""}) ${text.slice(0, 120)}`}`);
  }
  console.log(failed ? `${failed} scenario(s) did not behave as expected.` : "All scenarios behaved as expected.");
  process.exit(failed ? 1 : 0);
}

void main();
