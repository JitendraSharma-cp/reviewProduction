import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Better Auth's endpoints: sign-in, sign-out, session, two-step verification. Sign-up is switched off.
const handler = () => toNextJsHandler(getAuth());
export const GET = (request: Request) => handler().GET(request);
export const POST = (request: Request) => handler().POST(request);
