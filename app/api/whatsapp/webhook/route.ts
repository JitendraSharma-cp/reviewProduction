import { getAppDb } from "@/lib/db/app";
import { loadOnly } from "@/lib/env";
import { handleWhatsAppWebhook } from "@/lib/whatsapp/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function config() {
  const env = loadOnly(["WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN"]);
  return { appSecret: env.WHATSAPP_APP_SECRET, verifyToken: env.WHATSAPP_VERIFY_TOKEN };
}

export const GET = (request: Request) => handleWhatsAppWebhook(request, getAppDb(), config());
export const POST = (request: Request) => handleWhatsAppWebhook(request, getAppDb(), config());
