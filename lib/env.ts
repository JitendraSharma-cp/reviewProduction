import { z } from "zod";

// One place that reads the environment. Nothing here runs at import time, so
// `next build` and the tests work without any secrets; the first real use fails
// loudly with the names of the variables that are wrong.

const databaseUrl = z
  .string()
  .min(1)
  .refine((value) => URL.canParse(value) && /^postgres(ql)?:$/.test(new URL(value).protocol), "must be a postgresql:// URL");

const schema = z.object({
  // The table owner, direct (not pooled) connection. Migrations and scripts only.
  DATABASE_URL_DIRECT: databaseUrl,
  // The table owner, pooled connection. Not used by the app: the owner bypasses row-level security.
  DATABASE_URL_POOLED: databaseUrl.optional(),
  // The non-owner role the application connects as (created in phase 2).
  APP_DATABASE_URL: databaseUrl.optional(),
  // The super admin dashboard's database role (phase 7). Used only by code that has first checked a super admin session.
  ADMIN_DATABASE_URL: databaseUrl.optional(),
  // Signs login cookies and encrypts two-step secrets in Better Auth: at least 32 random characters. openssl rand -base64 32
  BETTER_AUTH_SECRET: z.string().min(32).optional(),
  // The public address of this app, for links in invites and for login cookies, for example https://reviews.example.com.
  APP_BASE_URL: z.string().refine((v) => URL.canParse(v) && /^https?:$/.test(new URL(v).protocol), "must be an http(s) URL").optional(),
  // Cloudflare Turnstile for the public form. Without the secret, the form refuses to run in production.
  TURNSTILE_SECRET_KEY: z.string().min(1).optional(),

  // Encrypts each tenant's WhatsApp token at rest: 32 random bytes, base64. Needed only for tenants with their own number.
  MASTER_KEY: z
    .string()
    .refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 bytes, base64 encoded (openssl rand -base64 32)")
    .optional(),
  // The secret the job tick endpoint expects in x-tick-secret. Without it the endpoint refuses every call.
  TICK_SECRET: z.string().min(16).optional(),

  // CreatPix's own WhatsApp number, used by tenants whose sender mode is "shared".
  WHATSAPP_PHONE_NUMBER_ID: z.string().regex(/^\d+$/, "must be numeric").optional(),
  WHATSAPP_ACCESS_TOKEN: z.string().min(1).optional(),
  WHATSAPP_API_VERSION: z.string().regex(/^v\d+\.\d+$/, "looks like v25.0").default("v25.0"),
  // Default message template when a tenant has none of its own.
  WA_TEMPLATE_CLIENT_BUTTONS: z.string().min(1).optional(),
  // Meta's webhook: the app secret signs every POST, the verify token answers the one-time GET challenge.
  WHATSAPP_APP_SECRET: z.string().min(1).optional(),
  WHATSAPP_VERIFY_TOKEN: z.string().min(1).optional(),
  // Default template for the owner's alert about private feedback, when a tenant has none of its own.
  WA_TEMPLATE_OWNER_ALERT: z.string().min(1).optional(),

  // Where server errors are reported (Sentry project DSN). Without it nothing is sent.
  SENTRY_DSN: z.string().refine((v) => URL.canParse(v) && /^https?:$/.test(new URL(v).protocol), "must be a Sentry DSN URL").optional(),
  // Encrypts database backups. Optional: if unset, a key is derived from MASTER_KEY.
  BACKUP_KEY: z
    .string()
    .refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 bytes, base64 encoded (openssl rand -base64 32)")
    .optional(),

  // Summarises private feedback for the owner. Without a key the rule-based summary is used.
  GEMINI_API_KEY: z.string().min(1).optional(),
  GEMINI_MODEL: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/, "a model name").default("gemini-3.1-flash-lite"),
  GEMINI_FALLBACK_MODEL: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/, "a model name").default("gemini-flash-lite-latest"),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = schema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
    throw new Error(`Invalid environment: ${problems}`);
  }
  return result.data;
}

/**
 * Reads and checks only the named settings. A module that needs one or two of them (the encryption key, the tick secret)
 * should not have to fail because an unrelated one, like the database URL, is missing.
 */
export function loadOnly<K extends keyof Env>(keys: K[], source: Record<string, string | undefined> = process.env): Pick<Env, K> {
  const mask = Object.fromEntries(keys.map((key) => [key, true])) as { [P in K]: true };
  const result = schema.pick(mask as never).safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
    throw new Error(`Invalid environment: ${problems}`);
  }
  return result.data as Pick<Env, K>;
}
