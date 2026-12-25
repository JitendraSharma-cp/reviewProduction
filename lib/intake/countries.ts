/**
 * The countries a business can pick as its default. A phone number typed or sent without a country code is read as
 * belonging to the business's default country (India unless it picks another). `national` is the length of a national
 * number without the leading trunk 0.
 */
export interface Country {
  code: string;
  name: string;
  dial: string;
  national: number;
}

export const DEFAULT_COUNTRY = "IN";

export const COUNTRIES: readonly Country[] = [
  { code: "IN", name: "India", dial: "91", national: 10 },
  { code: "US", name: "United States", dial: "1", national: 10 },
  { code: "CA", name: "Canada", dial: "1", national: 10 },
  { code: "GB", name: "United Kingdom", dial: "44", national: 10 },
  { code: "AE", name: "United Arab Emirates", dial: "971", national: 9 },
  { code: "SG", name: "Singapore", dial: "65", national: 8 },
  { code: "AU", name: "Australia", dial: "61", national: 9 },
  { code: "NZ", name: "New Zealand", dial: "64", national: 9 },
  { code: "SA", name: "Saudi Arabia", dial: "966", national: 9 },
  { code: "QA", name: "Qatar", dial: "974", national: 8 },
  { code: "KW", name: "Kuwait", dial: "965", national: 8 },
  { code: "OM", name: "Oman", dial: "968", national: 8 },
  { code: "BH", name: "Bahrain", dial: "973", national: 8 },
  { code: "NP", name: "Nepal", dial: "977", national: 10 },
  { code: "LK", name: "Sri Lanka", dial: "94", national: 9 },
  { code: "BD", name: "Bangladesh", dial: "880", national: 10 },
  { code: "PK", name: "Pakistan", dial: "92", national: 10 },
  { code: "ZA", name: "South Africa", dial: "27", national: 9 },
  { code: "DE", name: "Germany", dial: "49", national: 10 },
  { code: "FR", name: "France", dial: "33", national: 9 },
];

const BY_CODE = new Map(COUNTRIES.map((c) => [c.code, c]));

export const findCountry = (code: unknown): Country | undefined => (typeof code === "string" ? BY_CODE.get(code.trim().toUpperCase()) : undefined);

/** A country code from a form or a stored value, or India when it is missing or unknown. */
export const countryOrDefault = (code: unknown): string => findCountry(code)?.code ?? DEFAULT_COUNTRY;
