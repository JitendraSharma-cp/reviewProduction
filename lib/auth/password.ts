import { isPasswordCompromised } from "better-auth/plugins";
import { log } from "@/lib/log";

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;

// Passwords that pass a length rule and are still the first things anyone tries. The online breach check below catches
// far more; this list works offline and in tests.
const COMMON = new Set(
  [
    "password1234", "password12345", "123456789012", "qwertyuiop12", "iloveyou1234", "administrator", "welcome12345", "changeme1234",
    "letmein12345", "passw0rd1234", "password@123", "admin@123456", "abcdefgh1234", "1234567890ab", "qwerty123456", "000000000000",
  ].map((value) => value.toLowerCase())
);

/** The rules every new password must meet. Returns a message for the person, or null when it is fine. */
export function passwordProblem(password: string, email = ""): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > MAX_PASSWORD_LENGTH) return `Use at most ${MAX_PASSWORD_LENGTH} characters.`;
  if (/^(.)\1+$/.test(password)) return "That password is too easy to guess.";
  if (COMMON.has(password.toLowerCase())) return "That password is too common.";
  const local = email.split("@")[0]?.toLowerCase() ?? "";
  if (local.length >= 4 && password.toLowerCase().includes(local)) return "The password should not contain your email name.";
  return null;
}

/**
 * Whether the password is in a public breach list (Have I Been Pwned; only the first five characters of its hash leave
 * this server). If the service cannot be reached the check is skipped and a warning is logged: a person must still be able
 * to accept an invite when that site is down.
 */
export async function isBreached(password: string): Promise<boolean> {
  try {
    return await isPasswordCompromised(password);
  } catch (error) {
    log("warn", "breached-password check skipped", { error: error instanceof Error ? error.message : String(error) });
    return false;
  }
}
