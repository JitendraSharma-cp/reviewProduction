import type { ReactNode } from "react";
import { CountrySelect } from "@/components/CountrySelect";
import { Icon, type IconName } from "@/components/Icons";
import { inputClass } from "@/components/ui";

/**
 * The form controls of the settings and add screens. All of them are plain HTML inputs underneath, so a form works without
 * script, from the keyboard and with a screen reader.
 */

export function Field({ label, hint, children, className = "" }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={`block text-sm font-medium text-slate-800 ${className}`}>
      {label}
      {children}
      {hint ? <span className="mt-1.5 block text-xs font-normal leading-5 text-slate-500">{hint}</span> : null}
    </label>
  );
}

/** A text box with an icon inside it. */
export function IconInput({ icon, className = "", ...props }: { icon: IconName } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <span className={`relative mt-1.5 block ${className}`}>
      <Icon name={icon} className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input {...props} className={`${inputClass} !mt-0 pl-10`} />
    </span>
  );
}

/** An on/off switch over a real checkbox. */
export function Switch({ name, label, hint, defaultChecked }: { name: string; label: string; hint?: ReactNode; defaultChecked?: boolean }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4">
      <span className="min-w-0">
        <span className="block text-sm font-medium text-slate-800">{label}</span>
        {hint ? <span className="mt-0.5 block text-xs leading-5 text-slate-500">{hint}</span> : null}
      </span>
      <span className="relative mt-0.5 inline-flex shrink-0">
        <input type="checkbox" name={name} defaultChecked={defaultChecked} className="peer sr-only" />
        <span className="h-6 w-11 rounded-full bg-slate-300 transition peer-checked:bg-brand-600 peer-focus-visible:ring-4 peer-focus-visible:ring-brand-500/30" />
        <span className="pointer-events-none absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
      </span>
    </label>
  );
}

/** Radio buttons drawn as cards: one tap, everything visible. */
export function ChoiceCards({ name, legend, options, defaultValue }: { name: string; legend: string; options: ReadonlyArray<{ id: string; label: string; icon?: IconName }>; defaultValue: string }) {
  return (
    <fieldset>
      <legend className="text-sm font-medium text-slate-800">{legend}</legend>
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {options.map((option) => (
          <label key={option.id} className="relative cursor-pointer">
            <input type="radio" name={name} value={option.id} defaultChecked={option.id === defaultValue} className="peer sr-only" />
            <span className="flex h-full items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 peer-checked:border-brand-600 peer-checked:bg-brand-50 peer-checked:text-brand-800 peer-checked:ring-1 peer-checked:ring-brand-600 peer-focus-visible:ring-4 peer-focus-visible:ring-brand-500/30">
              {option.icon ? <Icon name={option.icon} className="h-4 w-4 shrink-0" /> : null}
              {option.label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** A row of radio buttons drawn as one control, for two or three short choices. */
export function RadioSegments({ name, legend, options, defaultValue }: { name: string; legend: string; options: ReadonlyArray<{ id: string; label: string }>; defaultValue: string }) {
  return (
    <fieldset>
      <legend className="text-sm font-medium text-slate-800">{legend}</legend>
      <div className="mt-1.5 inline-flex w-full gap-1 rounded-xl bg-slate-100 p-1 sm:w-auto">
        {options.map((option) => (
          <label key={option.id} className="flex-1 cursor-pointer sm:flex-none">
            <input type="radio" name={name} value={option.id} defaultChecked={option.id === defaultValue} className="peer sr-only" />
            <span className="block whitespace-nowrap rounded-lg px-4 py-2 text-center text-sm font-medium text-slate-600 transition peer-checked:bg-white peer-checked:text-slate-900 peer-checked:shadow-sm peer-focus-visible:ring-4 peer-focus-visible:ring-brand-500/30">
              {option.label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Country code and number joined into one control. */
export function PhoneField({ label = "WhatsApp number", name = "phone", country, defaultValue, required, hint }: { label?: string; name?: string; country?: string | null; defaultValue?: string; required?: boolean; hint?: ReactNode }) {
  return (
    <div className="block text-sm font-medium text-slate-800">
      {label}
      <div className="mt-1.5 flex rounded-xl border border-slate-300 bg-white shadow-sm focus-within:border-brand-500 focus-within:ring-4 focus-within:ring-brand-500/15">
        <CountrySelect value={country} label="Country code" className="!mt-0 !w-[9.5rem] shrink-0 !rounded-l-xl !rounded-r-none !border-0 !border-r !border-slate-200 !bg-slate-50 !shadow-none focus:!ring-0" />
        <input name={name} required={required} defaultValue={defaultValue} inputMode="tel" autoComplete="off" aria-label={label} placeholder="98765 43210" className="min-w-0 flex-1 rounded-r-xl bg-transparent px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none" />
      </div>
      {hint ? <span className="mt-1.5 block text-xs font-normal leading-5 text-slate-500">{hint}</span> : null}
    </div>
  );
}
