import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Db } from "@/lib/db/tenant";

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  /** Seconds until the current window ends, for a Retry-After header. */
  retryAfter: number;
}

/**
 * Counts one hit against `key` in a fixed window and says whether it is still within `limit`.
 * One atomic upsert, so concurrent requests cannot both slip under the limit. The window comes from the
 * database clock, so every server instance agrees on it.
 */
export async function hit(db: Db, key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
  const { rows } = await db.execute(sql`
    insert into rate_limits (key, window_start, count)
    values (${key}, to_timestamp(floor(extract(epoch from now()) / ${windowSeconds}) * ${windowSeconds}), 1)
    on conflict (key, window_start) do update set count = rate_limits.count + 1
    returning count, extract(epoch from (window_start + make_interval(secs => ${windowSeconds}) - now()))::int as remaining`);
  const row = rows[0] as { count: number; remaining: number };
  // Old windows are of no use. Clearing them now and then keeps the table small without a scheduled job.
  if (Math.random() < 0.01) void db.execute(sql`delete from rate_limits where window_start < now() - interval '1 day'`).catch(() => undefined);
  return { allowed: row.count <= limit, count: row.count, retryAfter: Math.max(1, row.remaining) };
}

/** Where a request came from, as seen by the host (Vercel sets x-forwarded-for). Hashed, so no raw address is stored. */
export function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || request.headers.get("x-real-ip") || "unknown";
  return createHash("sha256").update(ip).digest("hex").slice(0, 24);
}
