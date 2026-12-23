import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** A new webhook source: the public key goes in the URL, the secret goes to the sender, only its hash is stored. */
export function newSourceCredentials() {
  const publicKey = randomBytes(24).toString("base64url");
  const secret = `whs_${randomBytes(32).toString("base64url")}`;
  return { publicKey, secret, secretHash: hashSecret(secret) };
}

export const hashSecret = (secret: string): string => createHash("sha256").update(secret).digest("hex");

/**
 * Checks the secret a sender presented against the stored hash, in constant time. A source with no stored
 * hash accepts nothing. The secret comes from `x-webhook-secret` or `Authorization: Bearer`, never the URL,
 * because URLs end up in logs.
 */
export function secretMatches(request: Request, storedHash: string | null): boolean {
  if (!storedHash) return false;
  const bearer = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";
  const given = request.headers.get("x-webhook-secret") || bearer;
  if (!given) return false;
  const a = Buffer.from(hashSecret(given), "hex");
  const b = Buffer.from(storedHash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
