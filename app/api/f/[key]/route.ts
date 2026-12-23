import { getAppDb } from "@/lib/db/app";
import { captchaMode, verifyTurnstile } from "@/lib/intake/captcha";
import { submitPublicForm, type FormOutcome } from "@/lib/intake/publicForm";
import { log } from "@/lib/log";
import { clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY = 8 * 1024;

export async function POST(request: Request, context: { params: Promise<{ key: string }> }) {
  const { key } = await context.params;
  const wantsJson = (request.headers.get("content-type") ?? "").includes("application/json");
  const back = (query: string) => new Response(null, { status: 303, headers: { location: `/f/${encodeURIComponent(key)}?${query}` } });

  try {
    if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return Response.json({ ok: false, message: "Too large" }, { status: 413 });
    const text = await request.text();
    if (text.length > MAX_BODY) return Response.json({ ok: false, message: "Too large" }, { status: 413 });

    const fields = wantsJson ? (JSON.parse(text) as Record<string, unknown>) : Object.fromEntries(new URLSearchParams(text));
    const str = (value: unknown) => (typeof value === "string" ? value : "");
    const outcome: FormOutcome = await submitPublicForm(
      getAppDb(),
      key,
      {
        name: str(fields.name),
        phone: str(fields.phone),
        website: str(fields.website),
        consent: fields.consent === true || str(fields.consent) === "on" || str(fields.consent) === "true",
        captchaToken: str(fields["cf-turnstile-response"]) || str(fields.captchaToken) || undefined,
      },
      { visitor: clientKey(request), captcha: captchaMode(), verifyCaptcha: (token) => verifyTurnstile(token) }
    );

    if (wantsJson) {
      return outcome.ok
        ? Response.json({ ok: true })
        : Response.json({ ok: false, message: outcome.message, field: outcome.field }, { status: outcome.status, headers: outcome.retryAfter ? { "retry-after": String(outcome.retryAfter) } : {} });
    }
    return outcome.ok ? back("done=1") : back(`error=${encodeURIComponent(outcome.message)}${outcome.field ? `&field=${outcome.field}` : ""}`);
  } catch (error) {
    log("error", "form failed", { error: error instanceof Error ? error.message : String(error) });
    return wantsJson ? Response.json({ ok: false, message: "Something went wrong." }, { status: 500 }) : back("error=Something%20went%20wrong.%20Please%20try%20again.");
  }
}
