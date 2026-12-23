// Calling code and the length of a national number (without the trunk 0) for the countries we expect.
const COUNTRIES: Record<string, { code: string; national: number }> = {
  IN: { code: "91", national: 10 },
  US: { code: "1", national: 10 },
  CA: { code: "1", national: 10 },
  GB: { code: "44", national: 10 },
  AE: { code: "971", national: 9 },
  SG: { code: "65", national: 8 },
  AU: { code: "61", national: 9 },
  NZ: { code: "64", national: 9 },
  SA: { code: "966", national: 9 },
  QA: { code: "974", national: 8 },
  KW: { code: "965", national: 8 },
  OM: { code: "968", national: 8 },
  BH: { code: "973", national: 8 },
  NP: { code: "977", national: 10 },
  LK: { code: "94", national: 9 },
  BD: { code: "880", national: 10 },
  PK: { code: "92", national: 10 },
  ZA: { code: "27", national: 9 },
  DE: { code: "49", national: 10 },
  FR: { code: "33", national: 9 },
};

/**
 * Turns a phone number into WhatsApp's format: digits only, country code first, no "+".
 * Returns "" when it can't be read as one.
 *
 *   "+1 415 555 0123"  -> "14155550123"   an explicit "+" or "00" means any country
 *   "98765 43210"      -> "919876543210"  national number: the tenant's default country is added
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

  const country = COUNTRIES[defaultCountry.toUpperCase()];
  if (!explicit && country) {
    if (digits.length === country.national) digits = country.code + digits;
    else if (digits.length === country.national + 1 && digits.startsWith("0")) digits = country.code + digits.slice(1);
  }
  if (digits.length < 8 || digits.length > 15 || digits.startsWith("0")) return "";
  if (digits.startsWith("91") && digits.length !== 12) return "";
  return digits;
}

/** 919876543210 -> 9198••••3210, for screens and logs. */
export function maskPhone(phone: string): string {
  return phone.length <= 6 ? "••••" : `${phone.slice(0, 4)}${"•".repeat(phone.length - 8)}${phone.slice(-4)}`;
}
