import { findCountry } from "./countries";

/**
 * Turns a phone number into WhatsApp's format: digits only, country code first, no "+".
 * Returns "" when it can't be read as one.
 *
 *   "+1 415 555 0123"  -> "14155550123"   an explicit "+" or "00" means any country
 *   "98765 43210"      -> "919876543210"  national number: the business's default country (India unless it chose another) is added
 *   "09876543210"      -> "919876543210"  national number with the trunk 0
 *   "919876543210"     -> "919876543210"  already has its country code
 *
 * Limit: a national number from another country typed with no country code is read as the default
 * country. There is no way to tell them apart.
 */
export function normalizePhone(input: unknown, defaultCountry = "IN"): string {
  const raw = typeof input === "number" ? String(input) : typeof input === "string" ? input.trim() : "";
  let digits = raw.replace(/\D/g, "");
  const explicit = raw.startsWith("+") || digits.startsWith("00");
  if (digits.startsWith("00")) digits = digits.slice(2);

  const country = findCountry(defaultCountry);
  if (!explicit && country) {
    if (digits.length === country.national) digits = country.dial + digits;
    else if (digits.length === country.national + 1 && digits.startsWith("0")) digits = country.dial + digits.slice(1);
  }
  if (digits.length < 8 || digits.length > 15 || digits.startsWith("0")) return "";
  if (digits.startsWith("91") && digits.length !== 12) return "";
  return digits;
}

/** 919876543210 -> 9198••••3210, for screens and logs. */
export function maskPhone(phone: string): string {
  return phone.length <= 6 ? "••••" : `${phone.slice(0, 4)}${"•".repeat(phone.length - 8)}${phone.slice(-4)}`;
}
