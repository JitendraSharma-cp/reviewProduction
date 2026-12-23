import { loadEnv } from "@/lib/env";

export type CaptchaMode = "off" | "on" | "unavailable";

/**
 * Cloudflare Turnstile on the public form.
 *   on           a secret is set: every submission must carry a valid token
 *   off          no secret, development only: the form works without a challenge
 *   unavailable  no secret in production: the form refuses to run rather than be open to bots
 */
export function captchaMode(env: { TURNSTILE_SECRET_KEY?: string } = loadEnv(), nodeEnv = process.env.NODE_ENV): CaptchaMode {
  if (env.TURNSTILE_SECRET_KEY) return "on";
  return nodeEnv === "production" ? "unavailable" : "off";
}

export async function verifyTurnstile(token: string | undefined, secret = loadEnv().TURNSTILE_SECRET_KEY): Promise<boolean> {
  if (!token || !secret) return false;
  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(5000),
    });
    return ((await response.json()) as { success?: boolean }).success === true;
  } catch {
    return false;
  }
}
