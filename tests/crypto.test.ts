import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "@/lib/crypto/secrets";

const master = randomBytes(32);
const tenantA = "11111111-1111-1111-1111-111111111111";
const tenantB = "22222222-2222-2222-2222-222222222222";

describe("encrypting tenant secrets", () => {
  it("round-trips", () => {
    const stored = encryptSecret("EAAB-token-123", tenantA, "whatsapp_access_token", master);
    expect(decryptSecret(stored, tenantA, "whatsapp_access_token", master)).toBe("EAAB-token-123");
  });

  it("never stores the secret in readable form, and tags the key version", () => {
    const stored = encryptSecret("EAAB-token-123", tenantA, "f", master);
    expect(stored).not.toContain("EAAB");
    expect(stored).toMatch(/^v1\.[\w-]+\.[\w-]+$/);
  });

  it("uses a fresh nonce every time", () => {
    const a = encryptSecret("same", tenantA, "f", master);
    const b = encryptSecret("same", tenantA, "f", master);
    expect(a).not.toBe(b);
    expect(decryptSecret(a, tenantA, "f", master)).toBe(decryptSecret(b, tenantA, "f", master));
  });

  it("refuses a ciphertext moved to another tenant or another field", () => {
    const stored = encryptSecret("secret", tenantA, "whatsapp_access_token", master);
    expect(() => decryptSecret(stored, tenantB, "whatsapp_access_token", master)).toThrow(/could not be decrypted/);
    expect(() => decryptSecret(stored, tenantA, "other_field", master)).toThrow(/could not be decrypted/);
  });

  it("refuses the wrong master key and tampered data", () => {
    const stored = encryptSecret("secret", tenantA, "f", master);
    expect(() => decryptSecret(stored, tenantA, "f", randomBytes(32))).toThrow(/could not be decrypted/);
    const [version, nonce, body] = stored.split(".");
    const flipped = Buffer.from(body, "base64url");
    flipped[0] ^= 1;
    expect(() => decryptSecret(`${version}.${nonce}.${flipped.toString("base64url")}`, tenantA, "f", master)).toThrow(/could not be decrypted/);
  });

  it("rejects values that are not in the stored format", () => {
    expect(() => decryptSecret("plain text", tenantA, "f", master)).toThrow(/known format/);
    expect(() => decryptSecret("v1.abc.def", tenantA, "f", master)).toThrow(/too short/);
  });

  it("gives each tenant its own key", () => {
    const a = encryptSecret("x", tenantA, "f", master);
    // Same plaintext, same nonce would still differ across tenants: decrypting with the other tenant's key fails above.
    expect(a.split(".")[2]).not.toBe(encryptSecret("x", tenantB, "f", master).split(".")[2]);
  });

  it("says plainly when the master key is not configured", () => {
    const saved = process.env.MASTER_KEY;
    delete process.env.MASTER_KEY;
    try {
      expect(() => encryptSecret("x", tenantA, "f")).toThrow(/MASTER_KEY is not set/);
    } finally {
      if (saved) process.env.MASTER_KEY = saved;
    }
  });
});
