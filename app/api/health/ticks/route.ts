import { getAppDb } from "@/lib/db/app";
import { lastTickAt } from "@/lib/jobs/tick";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STALE_SECONDS = 600;

/**
 * For an uptime monitor (and, later, the dashboard banner): 200 while the job tick ran in the last ten minutes, 503 when
 * it did not, which means delayed sends are not going out.
 */
export async function GET() {
  const at = await lastTickAt(getAppDb()).catch(() => null);
  const age = at ? Math.round((Date.now() - at.getTime()) / 1000) : null;
  const healthy = age !== null && age <= STALE_SECONDS;
  return Response.json({ ok: healthy, lastTickAt: at?.toISOString() ?? null, ageSeconds: age }, { status: healthy ? 200 : 503, headers: { "cache-control": "no-store" } });
}
