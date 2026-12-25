import { after } from "next/server";
import { getAppDb } from "@/lib/db/app";
import { submitPrivateFeedback } from "@/lib/escalation";
import { tickIfIdle } from "@/lib/jobs/opportunistic";
import { TOKEN_PATTERN } from "@/lib/links";
import { log } from "@/lib/log";
import { clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY = 8 * 1024;

export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  const wantsJson = (request.headers.get("content-type") ?? "").includes("application/json");
  const back = (query: string) => new Response(null, { status: 303, headers: { location: `/p/${encodeURIComponent(token)}?${query}`, "cache-control": "no-store" } });
  if (!TOKEN_PATTERN.test(token)) return Response.json({ ok: false, message: "This link is not valid." }, { status: 404 });

  try {
    if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return Response.json({ ok: false, message: "Too large" }, { status: 413 });
    const text = await request.text();
    if (text.length > MAX_BODY) return Response.json({ ok: false, message: "Too large" }, { status: 413 });

    let note: unknown;
    let website: unknown;
    if (wantsJson) {
      const body = JSON.parse(text) as Record<string, unknown>;
      ({ note, website } = body);
    } else {
      const form = new URLSearchParams(text);
      note = form.get("note") ?? "";
      website = form.get("website") ?? "";
    }

    const outcome = await submitPrivateFeedback(getAppDb(), token, { note, website }, { visitor: clientKey(request) });
    // Tell the owner soon, without waiting for the next tick. Outside a request (tests) the tick alone does it.
    if (outcome.ok) {
      try {
        after(() => tickIfIdle(getAppDb()));
      } catch {
        // not inside a request
      }
    }
    if (wantsJson) {
      return outcome.ok
        ? Response.json({ ok: true })
        : Response.json({ ok: false, message: outcome.message }, { status: outcome.status, headers: outcome.retryAfter ? { "retry-after": String(outcome.retryAfter) } : {} });
    }
    return outcome.ok ? back("done=1") : back(`error=${encodeURIComponent(outcome.message)}`);
  } catch (error) {
    log("error", "private feedback failed", { error: error instanceof Error ? error.message : String(error) });
    return wantsJson ? Response.json({ ok: false, message: "Something went wrong." }, { status: 500 }) : back("error=Something%20went%20wrong.%20Please%20try%20again.");
  }
}
