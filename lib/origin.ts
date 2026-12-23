/**
 * Refuses a browser request that came from another site. Session cookies are SameSite=Lax, which already keeps them off
 * cross-site POSTs; this is the second lock for routes that change data.
 */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).host === new URL(request.url).host || new URL(origin).host === request.headers.get("host");
  } catch {
    return false;
  }
}
