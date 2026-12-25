"use client";

import { useState } from "react";
import { TagInput } from "@/components/TagInput";
import { BUSINESS_TYPES, SERVICE_COUNT, SERVICE_LIMIT, SUGGESTED_SERVICES, type BusinessType } from "@/lib/form";

/** The kind of business and the services it sells. The suggestions follow the kind chosen. */
export function ProfileFields({ initialType, initialServices }: { initialType: BusinessType; initialServices: string[] }) {
  const [type, setType] = useState<BusinessType>(initialType);
  return (
    <>
      <fieldset>
        <legend className="text-sm font-medium text-slate-800">Kind of business</legend>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {BUSINESS_TYPES.map((option) => (
            <label key={option.id} className="relative cursor-pointer">
              <input type="radio" name="businessType" value={option.id} checked={type === option.id} onChange={() => setType(option.id)} className="peer sr-only" />
              <span className="flex h-full items-center rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 peer-checked:border-brand-600 peer-checked:bg-brand-50 peer-checked:text-brand-800 peer-checked:ring-1 peer-checked:ring-brand-600 peer-focus-visible:ring-4 peer-focus-visible:ring-brand-500/30">
                {option.label}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <p className="text-sm font-medium text-slate-800">Services you offer</p>
        <TagInput name="services" initial={initialServices} suggestions={SUGGESTED_SERVICES[type]} placeholder="Type a service and press Enter" max={SERVICE_COUNT} maxLength={SERVICE_LIMIT} />
      </div>
    </>
  );
}
