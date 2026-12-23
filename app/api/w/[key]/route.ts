import { after } from "next/server";
import { getAppDb } from "@/lib/db/app";
import { handleWebhook } from "@/lib/intake/handler";
import { tickIfIdle } from "@/lib/jobs/opportunistic";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ key: string }> }) {
  const { key } = await context.params;
  const db = getAppDb();
  const response = await handleWebhook(request, key, db);
  // After the answer is sent: a free extra trigger for the job tick, in case the cron service missed a minute.
  if (response.ok) after(() => tickIfIdle(db));
  return response;
}

// Senders and people checking the URL in a browser get the same answer as any unknown address.
export function GET() {
  return Response.json({ ok: false, error: "not found" }, { status: 404 });
}
