import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { loadOnly } from "@/lib/env";

/**
 * Encrypts a tenant's secrets (their WhatsApp token) before they reach the database.
 *
 *   AES-256-GCM, a fresh 12-byte nonce each time.
 *   One key per tenant and key version, derived from the master key with HKDF, so one tenant's key is of no use for
 *   another's data and no data keys need storing.
 *   The tenant and the field name are bound in as associated data: a ciphertext copied into another tenant's row, or
 *   into another column, fails to decrypt.
 *
 * Stored as  v<keyVersion>.<nonce>.<ciphertext+tag>  (base64url). `key_version` lets the master key be replaced later:
 * new writes use the new key, and old rows keep their version until they are re-encrypted.
 */

export const CURRENT_KEY_VERSION = 1;

function masterKey(): Buffer {
  const value = loadOnly(["MASTER_KEY"]).MASTER_KEY;
  if (!value) throw new Error("MASTER_KEY is not set, so tenant secrets cannot be encrypted or read.");
  return Buffer.from(value, "base64");
}

function tenantKey(master: Buffer, tenantId: string, version: number): Buffer {
  return Buffer.from(hkdfSync("sha256", master, Buffer.from("feedback-platform/secrets"), Buffer.from(`${tenantId}:v${version}`), 32));
}

export function encryptSecret(plaintext: string, tenantId: string, field: string, master: Buffer = masterKey()): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", tenantKey(master, tenantId, CURRENT_KEY_VERSION), nonce);
  cipher.setAAD(Buffer.from(`${tenantId}:${field}`));
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return `v${CURRENT_KEY_VERSION}.${nonce.toString("base64url")}.${body.toString("base64url")}`;
}

export function decryptSecret(stored: string, tenantId: string, field: string, master: Buffer = masterKey()): string {
  const match = /^v(\d+)\.([\w-]+)\.([\w-]+)$/.exec(stored);
  if (!match) throw new Error("Stored secret is not in a known format.");
  const body = Buffer.from(match[3], "base64url");
  if (body.length < 17) throw new Error("Stored secret is too short.");
  const decipher = createDecipheriv("aes-256-gcm", tenantKey(master, tenantId, Number(match[1])), Buffer.from(match[2], "base64url"));
  decipher.setAAD(Buffer.from(`${tenantId}:${field}`));
  decipher.setAuthTag(body.subarray(body.length - 16));
  try {
    return Buffer.concat([decipher.update(body.subarray(0, body.length - 16)), decipher.final()]).toString("utf8");
  } catch {
    // Wrong key, wrong tenant, wrong field or tampered data all look the same, on purpose.
    throw new Error("Stored secret could not be decrypted.");
  }
}
