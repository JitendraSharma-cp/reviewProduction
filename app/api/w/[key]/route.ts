import { getAppDb } from "@/lib/db/app";
import { handleWebhook } from "@/lib/intake/handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ key: string }> }) {
  const { key } = await context.params;
  return handleWebhook(request, key, getAppDb());
}

// Senders and people checking the URL in a browser get the same answer as any unknown address.
export function GET() {
  return Response.json({ ok: false, error: "not found" }, { status: 404 });
}
