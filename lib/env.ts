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
  // Cloudflare Turnstile for the public form. Without the secret, the form refuses to run in production.
  TURNSTILE_SECRET_KEY: z.string().min(1).optional(),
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
