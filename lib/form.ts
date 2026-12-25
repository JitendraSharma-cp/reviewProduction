/**
 * The private feedback form a customer sees, and what a business may change about it. The public page, the live preview in
 * Settings and the code that saves it all use this file, so they cannot disagree. It has no server-only imports: the
 * preview runs it in the browser.
 */

export const BUSINESS_TYPES = [
  { id: "restaurant", label: "Restaurant or café" },
  { id: "salon", label: "Salon or spa" },
  { id: "clinic", label: "Clinic or dental" },
  { id: "hotel", label: "Hotel or stay" },
  { id: "retail", label: "Shop or retail" },
  { id: "other", label: "Something else" },
] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number]["id"];

export const businessTypeOf = (value: unknown): BusinessType => BUSINESS_TYPES.find((t) => t.id === value)?.id ?? "other";
export const businessTypeLabel = (value: unknown): string => BUSINESS_TYPES.find((t) => t.id === businessTypeOf(value))!.label;

/** A starting service list for each kind of business. The owner keeps, changes or replaces it. */
export const SUGGESTED_SERVICES: Record<BusinessType, string[]> = {
  restaurant: ["Dine in", "Takeaway", "Home delivery", "Party booking"],
  salon: ["Haircut", "Hair colour", "Facial", "Massage", "Manicure and pedicure"],
  clinic: ["Consultation", "Cleaning", "Filling", "Root canal", "Follow-up visit"],
  hotel: ["Room stay", "Banquet", "Restaurant dining", "Spa"],
  retail: ["Purchase", "Repair", "Exchange"],
  other: [],
};

/** Shown when the business has set no quick messages and the AI has not written any. */
export const DEFAULT_QUICK: Record<BusinessType, string[]> = {
  restaurant: ["The food could be better", "Service was slow", "Staff could be more polite"],
  salon: ["I had to wait too long", "Not the result I asked for", "Staff could be more attentive"],
  clinic: ["I had to wait too long", "Things were not explained clearly", "The billing was confusing"],
  hotel: ["The room was not clean", "Check-in took too long", "Staff could be more helpful"],
  retail: ["Product quality was not good", "Billing took too long", "Staff was not helpful"],
  other: ["I had to wait too long", "The quality was not as expected", "Staff could be more helpful"],
};

/** Colour choices for the form. Full class names, so Tailwind finds them. Each button colour is dark enough for white text. */
export const ACCENTS = [
  { id: "indigo", label: "Indigo", dot: "bg-indigo-600", button: "bg-indigo-600 hover:bg-indigo-700 focus-visible:outline-indigo-600", mark: "from-indigo-500 to-violet-600", wash: "from-indigo-50", chip: "hover:border-indigo-400 hover:bg-indigo-50", field: "focus:border-indigo-500 focus:ring-indigo-500/15", link: "text-indigo-700" },
  { id: "emerald", label: "Green", dot: "bg-emerald-700", button: "bg-emerald-700 hover:bg-emerald-800 focus-visible:outline-emerald-700", mark: "from-emerald-500 to-teal-700", wash: "from-emerald-50", chip: "hover:border-emerald-400 hover:bg-emerald-50", field: "focus:border-emerald-600 focus:ring-emerald-600/15", link: "text-emerald-800" },
  { id: "rose", label: "Rose", dot: "bg-rose-600", button: "bg-rose-600 hover:bg-rose-700 focus-visible:outline-rose-600", mark: "from-rose-500 to-pink-700", wash: "from-rose-50", chip: "hover:border-rose-400 hover:bg-rose-50", field: "focus:border-rose-500 focus:ring-rose-500/15", link: "text-rose-700" },
  { id: "orange", label: "Orange", dot: "bg-orange-700", button: "bg-orange-700 hover:bg-orange-800 focus-visible:outline-orange-700", mark: "from-orange-500 to-red-600", wash: "from-orange-50", chip: "hover:border-orange-400 hover:bg-orange-50", field: "focus:border-orange-600 focus:ring-orange-600/15", link: "text-orange-800" },
  { id: "sky", label: "Blue", dot: "bg-sky-700", button: "bg-sky-700 hover:bg-sky-800 focus-visible:outline-sky-700", mark: "from-sky-500 to-blue-700", wash: "from-sky-50", chip: "hover:border-sky-400 hover:bg-sky-50", field: "focus:border-sky-600 focus:ring-sky-600/15", link: "text-sky-800" },
  { id: "slate", label: "Charcoal", dot: "bg-slate-800", button: "bg-slate-800 hover:bg-slate-900 focus-visible:outline-slate-800", mark: "from-slate-600 to-slate-900", wash: "from-slate-100", chip: "hover:border-slate-500 hover:bg-slate-100", field: "focus:border-slate-700 focus:ring-slate-700/15", link: "text-slate-800" },
] as const;
export type Accent = (typeof ACCENTS)[number];
export const accentOf = (id: unknown): Accent => ACCENTS.find((a) => a.id === id) ?? ACCENTS[0];

export interface FormConfig {
  heading?: string;
  intro?: string;
  placeholder?: string;
  submitLabel?: string;
  thankTitle?: string;
  thankBody?: string;
  showGoogle?: boolean;
  googleText?: string;
  googleButton?: string;
  quickMessages?: string[];
  accent?: string;
}

export interface AiQuickCache {
  messages: string[];
  /** When it was last asked, so a failing AI is not asked again at once. */
  at: string;
  /** The business type it was written for. */
  forType: string;
}

export const TEXT_FIELDS = ["heading", "intro", "placeholder", "submitLabel", "thankTitle", "thankBody", "googleText", "googleButton"] as const;
export type TextField = (typeof TEXT_FIELDS)[number];

/** {name}, {business} and {service} are replaced when the customer sees the text. */
export const DEFAULT_FORM: Record<TextField, string> = {
  heading: "We are sorry. Tell us what happened.",
  intro: "Only the team at {business} will read this.",
  placeholder: "Tell us in your own words.",
  submitLabel: "Send privately",
  thankTitle: "Thank you, {name}",
  thankBody: "{business} has your feedback and will look into it.",
  googleText: "Found our service amazing? Rate us on Google.",
  googleButton: "Rate us on Google",
};

export const FIELD_LIMITS: Record<TextField, number> = { heading: 90, intro: 200, placeholder: 80, submitLabel: 30, thankTitle: 60, thankBody: 240, googleText: 120, googleButton: 30 };
export const QUICK_LIMIT = 60;
export const QUICK_COUNT = 3;
export const SERVICE_LIMIT = 60;
export const SERVICE_COUNT = 30;

const oneLine = (value: unknown, max: number): string =>
  typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";

/** Trims, drops blanks and repeats (ignoring case), and limits the count. */
export function cleanList(list: unknown, count: number, length: number): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const text = oneLine(item, length);
    if (!text || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    out.push(text);
    if (out.length === count) break;
  }
  return out;
}

/** What gets stored: only what differs from the default, so improving a default later reaches everyone who kept it. */
export function cleanFormConfig(raw: Record<string, unknown>): FormConfig {
  const out: FormConfig = {};
  for (const field of TEXT_FIELDS) {
    const text = oneLine(raw[field], FIELD_LIMITS[field]);
    if (text && text !== DEFAULT_FORM[field]) out[field] = text;
  }
  const quick = cleanList(raw.quickMessages, QUICK_COUNT, QUICK_LIMIT);
  if (quick.length) out.quickMessages = quick;
  if (raw.showGoogle === false) out.showGoogle = false;
  const accent = accentOf(raw.accent).id;
  if (accent !== ACCENTS[0].id) out.accent = accent;
  return out;
}

export interface FormValues {
  /** Blank when the business never learned the customer's name. */
  name: string;
  business: string;
  service: string;
}

export function fillText(text: string, values: FormValues): string {
  // With no name, "Thank you, {name}" reads "Thank you" rather than "Thank you, there".
  const named = values.name ? text : text.replace(/[\s,]*\{name\}/g, "");
  return named.replaceAll("{name}", values.name).replaceAll("{business}", values.business).replaceAll("{service}", values.service);
}

export type QuickSource = "yours" | "ai" | "default";

/** The business's own quick messages, else the AI's, else the standard ones for its kind of business. */
export function quickMessagesFor(config: FormConfig, type: BusinessType, ai: AiQuickCache | null | undefined): { messages: string[]; source: QuickSource } {
  const own = cleanList(config.quickMessages, QUICK_COUNT, QUICK_LIMIT);
  if (own.length) return { messages: own, source: "yours" };
  const written = ai && ai.forType === type ? cleanList(ai.messages, QUICK_COUNT, QUICK_LIMIT) : [];
  if (written.length) return { messages: written, source: "ai" };
  return { messages: DEFAULT_QUICK[type], source: "default" };
}

export interface FormView extends Record<TextField, string> {
  showGoogle: boolean;
  quickMessages: string[];
  accentId: string;
}

/** Everything the page shows, with defaults filled in and {name}, {business}, {service} replaced. */
export function resolveForm(config: FormConfig, type: BusinessType, ai: AiQuickCache | null | undefined, values: FormValues): FormView {
  const texts = Object.fromEntries(TEXT_FIELDS.map((field) => [field, fillText(config[field] || DEFAULT_FORM[field], values)])) as Record<TextField, string>;
  return { ...texts, showGoogle: config.showGoogle !== false, quickMessages: quickMessagesFor(config, type, ai).messages, accentId: accentOf(config.accent).id };
}
