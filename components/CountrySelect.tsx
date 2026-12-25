import { COUNTRIES, countryOrDefault } from "@/lib/intake/countries";
import { inputClass } from "@/components/ui";

/**
 * A country picker that shows the calling code, e.g. "India (+91)". India is chosen unless the business has set another
 * default. Plain `<select>`, so it works without any script.
 */
export function CountrySelect({ name = "country", value, className = "", label }: { name?: string; value?: string | null; className?: string; label: string }) {
  return (
    <select name={name} defaultValue={countryOrDefault(value)} aria-label={label} className={`${inputClass} ${className}`}>
      {COUNTRIES.map((c) => (
        <option key={c.code} value={c.code}>
          {c.name} (+{c.dial})
        </option>
      ))}
    </select>
  );
}
