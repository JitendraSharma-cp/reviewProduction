import { createHash, timingSafeEqual } from "node:crypto";
import { getAppDb } from "@/lib/db/app";
import { loadOnly } from "@/lib/env";
import { defaultHandlers } from "@/lib/jobs/handlers";
import { runTick } from "@/lib/jobs/tick";
import { log } from "@/lib/log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// cron-job.org gives up after 30 seconds. The tick stops starting jobs after 20.
export const maxDuration = 30;

const digest = (value: string) => createHash("sha256").update(value).digest();

function authorised(request: Request, secret: string | undefined): boolean {
  if (!secret) return false;
  const given = request.headers.get("x-tick-secret") ?? request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  return timingSafeEqual(digest(given), digest(secret));
}

/** Called every minute by cron-job.org (and by a GitHub Actions backup). Answers a few bytes: cron-job.org reads at most 64 KB. */
export async function POST(request: Request) {
  if (!authorised(request, loadOnly(["TICK_SECRET"]).TICK_SECRET)) return Response.json({ ok: false }, { status: 401 });
  try {
    const result = await runTick(getAppDb(), { handlers: defaultHandlers() });
    return Response.json({ ok: true, n: result.claimed }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    log("error", "tick failed", { error: error instanceof Error ? error.message : String(error) });
    // 500 makes cron-job.org count a failure. After 25 in a row it switches the job off, so a real outage is not hidden.
    return Response.json({ ok: false }, { status: 500 });
  }
}

export function GET() {
  return Response.json({ ok: false }, { status: 404 });
}
