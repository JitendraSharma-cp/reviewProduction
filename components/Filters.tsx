import Link from "next/link";

/** A row of status chips that keep the other filters. Plain links, no script. On a phone the row scrolls sideways. */
export function StatusFilter({ base, params, name = "status", options, labels = {} }: { base: string; params: Record<string, string | undefined>; name?: string; options: string[]; labels?: Record<string, string> }) {
  const href = (value?: string) => {
    const query = new URLSearchParams();
    for (const [key, v] of Object.entries(params)) if (v && key !== name && key !== "page") query.set(key, v);
    if (value) query.set(name, value);
    const text = query.toString();
    return text ? `${base}?${text}` : base;
  };
  const chip = (active: boolean) =>
    `shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium ring-1 ring-inset transition ${active ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-slate-600 ring-slate-300 hover:bg-slate-50 hover:text-slate-900"}`;
  return (
    <div className="thin-scroll -mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Filter by status">
      <Link href={href()} className={chip(!params[name])} aria-current={!params[name] ? "true" : undefined}>
        All
      </Link>
      {options.map((option) => (
        <Link key={option} href={href(option)} className={chip(params[name] === option)} aria-current={params[name] === option ? "true" : undefined}>
          {labels[option] ?? option.charAt(0).toUpperCase() + option.slice(1).replace("_", " ")}
        </Link>
      ))}
    </div>
  );
}
