import { getAppDb } from "@/lib/db/app";
import { googleReviewUrl, loadLink, recordReviewOpen, TOKEN_PATTERN } from "@/lib/links";
import { log } from "@/lib/log";
import { clientKey, hit } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Link-preview fetchers and crawlers open links the customer never tapped. They are sent on without being counted.
const BOT = /bot|crawl|spider|preview|facebookexternalhit|whatsapp\/|slurp|headless|curl|wget|python-requests|go-http-client/i;

const HEADERS = { "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow" };

function page(status: number, message: string) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Review link</title></head><body style="font-family:system-ui,sans-serif;max-width:28rem;margin:4rem auto;padding:0 1.5rem;color:#111"><p>${message}</p></body></html>`;
  return new Response(html, { status, headers: { ...HEADERS, "content-type": "text/html; charset=utf-8" } });
}

/**
 * The first button of the message. It takes the customer to Google's review form, and notes that the link was opened.
 * It never asks anything, never waits for anything and never holds anyone back from Google.
 */
async function open(request: Request, context: { params: Promise<{ token: string }> }, record: boolean) {
  const { token } = await context.params;
  if (!TOKEN_PATTERN.test(token)) return page(404, "This link is not valid.");

  try {
    const db = getAppDb();
    const link = await loadLink(db, token);
    if (!link) return page(404, "This link is not valid.");
    const target = googleReviewUrl(link.googlePlaceId);
    if (!target) return page(503, "The review page is not set up yet. Please try again later.");

    const human = record && !BOT.test(request.headers.get("user-agent") ?? "");
    if (human && (await hit(db, `review-open:${clientKey(request)}`, 60, 60 * 60)).allowed) {
      // A failure to note the visit must never stop the customer reaching Google.
      await recordReviewOpen(db, link.tenantId, link.requestId).catch((error) => log("error", "review open not recorded", { error: error instanceof Error ? error.message : String(error) }));
    }
    return new Response(null, { status: 302, headers: { ...HEADERS, location: target } });
  } catch (error) {
    log("error", "review link failed", { error: error instanceof Error ? error.message : String(error) });
    return page(500, "Something went wrong. Please try again.");
  }
}

export const GET = (request: Request, context: { params: Promise<{ token: string }> }) => open(request, context, true);
export const HEAD = (request: Request, context: { params: Promise<{ token: string }> }) => open(request, context, false);
