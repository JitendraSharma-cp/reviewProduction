import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuthMiddleware, APIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins";
import { drizzle } from "drizzle-orm/node-postgres";
import { createHash } from "node:crypto";
import { getAppPool } from "@/lib/db/app";
import * as schema from "@/lib/db/schema";
import { loadOnly } from "@/lib/env";
import { hit } from "@/lib/ratelimit";
import { getAppDb } from "@/lib/db/app";

/**
 * Login. Better Auth, self-hosted, writing to our own Postgres tables (so there is no vendor to leave later).
 *
 *   - No public sign-up. Accounts are made only from one-time invite links (lib/auth/invites.ts) or the bootstrap script.
 *   - The session lives in an httpOnly, SameSite=Lax cookie (Secure when the app is served over https), never in localStorage.
 *   - Two-step verification (TOTP, with backup codes and a built-in lock after repeated wrong codes). It is required for
 *     super admins: lib/auth/session.ts does not let a super admin past the sign-in page until it is on.
 *   - Password: at least 12 characters (policy in lib/auth/password.ts, also used for invites).
 *   - Throttling: Better Auth's own limiter (kept in Postgres) per address and path, plus a per-email limit below.
 *   - Changing the password ends the user's other sessions.
 * Created on first use so the build and the tests need no secrets.
 */

export const MIN_PASSWORD = 12;
export const SESSION_DAYS = 7;

const sha = (value: string) => createHash("sha256").update(value).digest("hex");

function create() {
  const env = loadOnly(["BETTER_AUTH_SECRET", "APP_BASE_URL"]);
  if (!env.BETTER_AUTH_SECRET) throw new Error("BETTER_AUTH_SECRET is not set (at least 32 random characters).");
  const baseURL = (env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
  const secure = baseURL.startsWith("https://");

  return betterAuth({
    appName: "Feedback Platform",
    baseURL,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [baseURL],
    database: drizzleAdapter(drizzle(getAppPool(), { schema }), { provider: "pg", schema }),
    user: { modelName: "users" },
    session: { modelName: "sessions", expiresIn: SESSION_DAYS * 24 * 60 * 60, updateAge: 24 * 60 * 60, freshAge: 15 * 60 },
    account: { modelName: "accounts" },
    verification: { modelName: "verifications" },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD,
      maxPasswordLength: 128,
      autoSignIn: false,
      revokeSessionsOnPasswordReset: true,
    },
    advanced: {
      useSecureCookies: secure,
      ipAddress: { ipAddressHeaders: ["x-forwarded-for", "x-real-ip"] },
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax", secure },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      modelName: "authRateLimits",
      window: 60,
      max: 60,
      customRules: {
        "/sign-in/email": { window: 300, max: 8 },
        "/two-factor/verify-totp": { window: 300, max: 8 },
        "/two-factor/verify-backup-code": { window: 300, max: 8 },
        "/change-password": { window: 300, max: 6 },
      },
    },
    hooks: {
      // A guessing attack that rotates addresses is stopped by the per-email limit.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-in/email") return;
        const email = typeof ctx.body?.email === "string" ? ctx.body.email.trim().toLowerCase() : "";
        if (!email) return;
        const result = await hit(getAppDb(), `login:email:${sha(email)}`, 10, 15 * 60);
        if (!result.allowed) throw new APIError("TOO_MANY_REQUESTS", { message: "Too many sign-in attempts. Please wait a few minutes." });
      }),
    },
    plugins: [
      twoFactor({
        issuer: "Feedback Platform",
        schema: { twoFactor: { modelName: "twoFactors" } },
        backupCodeOptions: { amount: 10, length: 10 },
      }),
      nextCookies(),
    ],
  });
}

let cached: ReturnType<typeof create> | undefined;
export function getAuth() {
  return (cached ??= create());
}
