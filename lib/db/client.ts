import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

/**
 * pg treats sslmode=require as verify-full today but will weaken it in its next
 * major version. Asking for verify-full explicitly keeps the strict behaviour.
 */
export function withStrictSsl(connectionString: string): string {
  const url = new URL(connectionString);
  if (url.searchParams.get("sslmode") === "require") url.searchParams.set("sslmode", "verify-full");
  return url.toString();
}

export function createPool(connectionString: string, options: { max?: number } = {}): Pool {
  return new Pool({ connectionString: withStrictSsl(connectionString), max: options.max ?? 5, connectionTimeoutMillis: 15_000 });
}

export const createDb = (pool: Pool) => drizzle(pool);
