import Link from "next/link";
import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/Icons";
import { requestStatus } from "@/lib/status";

// The building blocks every screen is made from, so every screen looks and behaves the same: spacing, colour, focus rings,
// and how a table turns into cards on a phone are decided here once.

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600";

export const inputClass =
  "mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm transition placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-500/15 disabled:bg-slate-100 disabled:text-slate-500";
/** The same field with no top margin, for a search box that sits on its own. */
export const searchClass = inputClass.replace("mt-1.5 ", "");
export const buttonClass = `inline-flex items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700 active:bg-brand-800 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
export const ghostClass = `inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 shadow-sm transition hover:bg-slate-50 active:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
export const dangerClass = `inline-flex items-center justify-center gap-2 rounded-xl border border-rose-300 bg-white px-3.5 py-2 text-sm font-medium text-rose-700 shadow-sm transition hover:bg-rose-50 active:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;

export function PageTitle({ children, aside, description }: { children: ReactNode; aside?: ReactNode; description?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-[1.75rem] sm:leading-9">{children}</h1>
        {description ? <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">{description}</p> : null}
      </div>
      {aside ? <div className="flex shrink-0 flex-wrap items-center gap-2">{aside}</div> : null}
    </div>
  );
}

export function Card({ title, children, aside, description, className = "" }: { title?: string; children: ReactNode; aside?: ReactNode; description?: ReactNode; className?: string }) {
  return (
    <section className={`mb-5 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-card sm:mb-6 sm:p-6 ${className}`}>
      {title ? (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900">{title}</h2>
            {description ? <p className="mt-0.5 text-sm text-slate-500">{description}</p> : null}
          </div>
          {aside ? <div className="shrink-0 text-sm">{aside}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

const STAT_TONES = {
  slate: "bg-slate-100 text-slate-600",
  brand: "bg-brand-50 text-brand-600",
  green: "bg-emerald-50 text-emerald-600",
  amber: "bg-amber-50 text-amber-600",
  red: "bg-rose-50 text-rose-600",
  blue: "bg-sky-50 text-sky-600",
} as const;
export type StatTone = keyof typeof STAT_TONES;

/** One number with a label, an icon and an optional line of help. A tone other than slate means "look at this". */
export function Stat({ label, value, icon, tone = "slate", hint, href }: { label: string; value: ReactNode; icon: IconName; tone?: StatTone; hint?: string; href?: string }) {
  const body = (
    <div className="flex flex-col items-start gap-2 sm:flex-row sm:gap-4">
      <span className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl sm:h-11 sm:w-11 ${STAT_TONES[tone]}`}>
        <Icon name={icon} className="h-5 w-5" />
      </span>
      <div className="min-w-0">
        <p className="text-sm font-medium text-slate-500">{label}</p>
        <p className="mt-0.5 text-2xl font-semibold tracking-tight text-slate-900">{value}</p>
        {hint ? <p className="mt-0.5 text-xs text-slate-500">{hint}</p> : null}
      </div>
    </div>
  );
  const box = "block rounded-2xl border border-slate-200/80 bg-white p-4 shadow-card sm:p-5";
  return href ? (
    <Link href={href} className={`${box} transition hover:border-brand-200 hover:shadow-pop ${FOCUS}`}>
      {body}
    </Link>
  ) : (
    <div className={box}>{body}</div>
  );
}

export function StatGrid({ children, columns = 3 }: { children: ReactNode; columns?: 3 | 4 }) {
  return <div className={`mb-6 grid grid-cols-2 gap-3 sm:gap-4 ${columns === 4 ? "xl:grid-cols-4" : "lg:grid-cols-3"}`}>{children}</div>;
}

/** What a list shows when it has nothing in it yet: say what the list is for and what to do about it. */
export function EmptyState({ icon = "inbox", title, children, action }: { icon?: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-4 py-10 text-center">
      <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
        <Icon name={icon} className="h-6 w-6" />
      </span>
      <p className="mt-4 text-sm font-semibold text-slate-900">{title}</p>
      {children ? <p className="mt-1 max-w-sm text-sm text-slate-500">{children}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

/** What a page shows in place of a feature the super admin has turned off for this business. */
export function Locked({ what }: { what: string }) {
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-8 text-center shadow-card sm:p-12">
      <span className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
        <Icon name="lock" className="h-7 w-7" />
      </span>
      <p className="mt-4 text-base font-semibold text-slate-900">{what} is locked for your business</p>
      <p className="mx-auto mt-1 max-w-sm text-sm text-slate-600">Ask your provider to enable it, and it will appear here.</p>
    </div>
  );
}

/**
 * A card that opens and closes (a native details element, so it works without script and from the keyboard). `summary` is a
 * short line that stays visible when it is closed, such as "Sending is off".
 */
export function Collapsible({ title, summary, defaultOpen = false, danger = false, children }: { title: string; summary?: ReactNode; defaultOpen?: boolean; danger?: boolean; children: ReactNode }) {
  return (
    <details open={defaultOpen} className={`group mb-4 rounded-2xl border bg-white shadow-card ${danger ? "border-rose-200" : "border-slate-200/80"}`}>
      <summary className={`flex cursor-pointer list-none items-center gap-3 rounded-2xl p-4 transition hover:bg-slate-50/70 sm:px-6 [&::-webkit-details-marker]:hidden ${FOCUS}`}>
        <Icon name="chevright" className="h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 group-open:rotate-90" />
        <h2 className={`text-base font-semibold ${danger ? "text-rose-700" : "text-slate-900"}`}>{title}</h2>
        {summary ? <span className="ml-auto text-right text-sm font-normal text-slate-500">{summary}</span> : null}
      </summary>
      <div className="border-t border-slate-100 p-4 sm:p-6">{children}</div>
    </details>
  );
}

const TONES = {
  green: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
  red: "bg-rose-50 text-rose-700 ring-rose-600/20",
  amber: "bg-amber-50 text-amber-800 ring-amber-600/20",
  blue: "bg-sky-50 text-sky-700 ring-sky-600/20",
  gray: "bg-slate-100 text-slate-700 ring-slate-500/15",
} as const;
const DOTS: Record<keyof typeof TONES, string> = { green: "bg-emerald-500", red: "bg-rose-500", amber: "bg-amber-500", blue: "bg-sky-500", gray: "bg-slate-400" };

export function Badge({ tone = "gray", children }: { tone?: keyof typeof TONES; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${TONES[tone]}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${DOTS[tone]}`} aria-hidden="true" />
      {children}
    </span>
  );
}

/** The colour of a request, message or event status. */
export function statusTone(status: string | null | undefined): keyof typeof TONES {
  switch (status) {
    case "sent":
    case "delivered":
    case "read":
    case "processed":
    case "done":
    case "active":
    case "resolved":
      return "green";
    case "link_opened":
    case "scheduled":
    case "received":
    case "queued":
    case "running":
    case "pending":
    case "ready":
      return "blue";
    case "held":
    case "unknown":
    case "ignored":
    case "duplicate":
    case "paused":
    case "not_configured":
      return "amber";
    case "failed":
    case "escalated":
    case "cancelled":
      return "red";
    default:
      return "gray";
  }
}

const NOTICE: Record<string, { box: string; icon: IconName }> = {
  amber: { box: "border-amber-200 bg-amber-50 text-amber-900", icon: "alert" },
  red: { box: "border-rose-200 bg-rose-50 text-rose-900", icon: "xcircle" },
  green: { box: "border-emerald-200 bg-emerald-50 text-emerald-900", icon: "checkcircle" },
  blue: { box: "border-sky-200 bg-sky-50 text-sky-900", icon: "info" },
};

export function Notice({ tone = "amber", children }: { tone?: "amber" | "red" | "green" | "blue"; children: ReactNode }) {
  const style = NOTICE[tone];
  return (
    <div role={tone === "red" ? "alert" : "status"} className={`mb-5 flex gap-3 rounded-xl border p-3.5 text-sm leading-6 ${style.box}`}>
      <Icon name={style.icon} className="mt-0.5 h-5 w-5 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function Table({ head, children, empty }: { head: string[]; children: ReactNode; empty?: string }) {
  const rows = Children.toArray(children);
  // Each cell is told its column's name, which the phone layout shows beside the value.
  const labelled = rows.map((row) => {
    if (!isValidElement(row)) return row;
    const element = row as ReactElement<{ children?: ReactNode }>;
    const cells = Children.toArray(element.props.children).map((cell, index) => (isValidElement(cell) ? cloneElement(cell as ReactElement<{ label?: string }>, { label: head[index] }) : cell));
    return cloneElement(element, undefined, cells);
  });
  return (
    <div className="thin-scroll -mx-1 overflow-x-auto px-1">
      <table className="rtable w-full text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-xs font-semibold uppercase tracking-wide text-slate-500">
            {head.map((h) => (
              <th key={h} scope="col" className="whitespace-nowrap px-2 py-3 font-semibold lg:px-3">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 [&>tr]:transition-colors md:[&>tr:hover]:bg-slate-50/70">{labelled}</tbody>
      </table>
      {rows.length === 0 ? <EmptyState title={empty ?? "Nothing here yet."} /> : null}
    </div>
  );
}

export const Cell = ({ children, className = "", label }: { children: ReactNode; className?: string; label?: string }) => (
  <td data-label={label} className={`px-2 py-3 align-top text-slate-700 lg:px-3 ${className}`}>
    {children}
  </td>
);

export function Pagination({ page, pageSize, total, href }: { page: number; pageSize: number; total: number; href: (page: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav className="mt-4 flex items-center justify-between gap-3 text-sm" aria-label="Pages">
      {page > 1 ? (
        <Link href={href(page - 1)} className={ghostClass}>
          Previous
        </Link>
      ) : (
        <span className={`${ghostClass} pointer-events-none opacity-40`} aria-hidden="true">
          Previous
        </span>
      )}
      <span className="text-center text-slate-500">
        Page {page} of {pages}
        <span className="hidden sm:inline"> ({total} in all)</span>
      </span>
      {page < pages ? (
        <Link href={href(page + 1)} className={ghostClass}>
          Next
        </Link>
      ) : (
        <span className={`${ghostClass} pointer-events-none opacity-40`} aria-hidden="true">
          Next
        </span>
      )}
    </nav>
  );
}

export function when(value: Date | string | null | undefined): string {
  if (!value) return "";
  const d = typeof value === "string" ? new Date(value) : value;
  return d.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

export const pageParam = (raw: string | string[] | undefined): number => {
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  return Number.isInteger(n) && n >= 1 && n <= 100000 ? n : 1;
};

/** The pill for a request's state, with the same words everywhere. */
export function RequestPill({ status }: { status: string }) {
  const { label, tone, help } = requestStatus(status);
  return (
    <span title={help}>
      <Badge tone={tone}>{label}</Badge>
    </span>
  );
}

const AVATAR_TONES = ["bg-indigo-100 text-indigo-700", "bg-emerald-100 text-emerald-700", "bg-amber-100 text-amber-800", "bg-rose-100 text-rose-700", "bg-sky-100 text-sky-700", "bg-violet-100 text-violet-700"];

/** Initials on a colour that stays the same for the same name. Decorative: the name is always written next to it. */
export function Avatar({ name, className = "h-9 w-9 text-xs" }: { name: string; className?: string }) {
  if (!name.trim()) {
    return (
      <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500 ${className}`}>
        <Icon name="user" className="h-4 w-4" />
      </span>
    );
  }
  const words = name.trim().split(/\s+/);
  const initials = ((words[0]?.[0] ?? "?") + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase();
  const tone = AVATAR_TONES[[...name].reduce((sum, c) => sum + c.charCodeAt(0), 0) % AVATAR_TONES.length];
  return (
    <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${tone} ${className}`}>
      {initials}
    </span>
  );
}

/** A settings group: what it is about on the left, its controls in a card on the right (stacked on a small screen). */
export function SettingsSection({ title, description, children, id }: { title: string; description?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="grid grid-cols-1 gap-3 border-b border-slate-200/80 py-7 first:pt-0 last:border-b-0 lg:grid-cols-[17rem_minmax(0,1fr)] lg:gap-10">
      <div>
        <h2 className="text-base font-semibold text-slate-900">{title}</h2>
        {description ? <p className="mt-1 text-sm leading-6 text-slate-500">{description}</p> : null}
      </div>
      <div className="min-w-0 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-card sm:p-6">{children}</div>
    </section>
  );
}

/** One row of a funnel or breakdown: a name, a bar over its own lighter track, and the figure. */
export function Meter({ label, value, max, hint }: { label: string; value: number; max: number; hint?: string }) {
  const share = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 py-2 sm:gap-4">
      <span className="truncate text-sm text-slate-600">{label}</span>
      <span className="h-2.5 overflow-hidden rounded-full bg-brand-100" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max || 1} aria-valuenow={value}>
        <span className="block h-full rounded-full bg-brand-600" style={{ width: `${share}%` }} />
      </span>
      <span className="w-20 text-right text-sm font-semibold text-slate-900">
        {value}
        <span className="ml-1.5 text-xs font-normal text-slate-500">{hint ?? (max > 0 ? `${share}%` : "")}</span>
      </span>
    </div>
  );
}

/** Links that look like one control with a few positions, for switching between views of the same list. */
export function Segments({ items }: { items: Array<{ href: string; label: ReactNode; active: boolean }> }) {
  return (
    <div className="mb-5 inline-flex max-w-full gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1">
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.active ? "page" : undefined}
          className={`whitespace-nowrap rounded-lg px-3.5 py-1.5 text-sm font-medium transition ${item.active ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"} ${FOCUS}`}
        >
          {item.label}
        </Link>
      ))}
    </div>
  );
}
