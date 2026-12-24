import Link from "next/link";
import type { ReactNode } from "react";

// Small building blocks shared by the dashboards, so every screen looks and behaves the same.

export const inputClass = "mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-gray-900 focus:outline-none disabled:bg-gray-100";
export const buttonClass = "rounded-lg bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-700 disabled:opacity-50";
export const ghostClass = "rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50";

export function PageTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-4">
      <h1 className="text-xl font-semibold">{children}</h1>
      {aside}
    </div>
  );
}

export function Card({ title, children, aside }: { title?: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="mb-6 rounded-xl border border-gray-200 bg-white p-4">
      {title ? (
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500">{title}</h2>
          {aside}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** What a page shows in place of a feature the super admin has turned off for this business. */
export function Locked({ what }: { what: string }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-6 text-center">
      <p aria-hidden className="text-3xl">
        &#128274;
      </p>
      <p className="mt-2 font-medium">{what} is locked for your business</p>
      <p className="mt-1 text-sm text-gray-600">Ask your provider to enable it, and it will appear here.</p>
    </div>
  );
}

/**
 * A card that opens and closes (a native details element, so it works without script and from the keyboard). `summary` is a
 * short line that stays visible when it is closed, such as "Sending is off".
 */
export function Collapsible({ title, summary, defaultOpen = false, danger = false, children }: { title: string; summary?: ReactNode; defaultOpen?: boolean; danger?: boolean; children: ReactNode }) {
  return (
    <details open={defaultOpen} className={`group mb-4 rounded-xl border bg-white ${danger ? "border-red-200" : "border-gray-200"}`}>
      <summary className="flex cursor-pointer list-none items-center gap-3 p-4 [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="text-xs text-gray-400 transition-transform group-open:rotate-90">
          &#9654;
        </span>
        <h2 className={`text-sm font-semibold uppercase tracking-wide ${danger ? "text-red-700" : "text-gray-500"}`}>{title}</h2>
        {summary ? <span className="ml-auto text-sm font-normal normal-case text-gray-600">{summary}</span> : null}
      </summary>
      <div className="border-t border-gray-100 p-4">{children}</div>
    </details>
  );
}

const TONES: Record<string, string> = {
  green: "bg-green-100 text-green-800",
  red: "bg-red-100 text-red-800",
  amber: "bg-amber-100 text-amber-900",
  blue: "bg-blue-100 text-blue-800",
  gray: "bg-gray-100 text-gray-700",
};

export function Badge({ tone = "gray", children }: { tone?: keyof typeof TONES; children: ReactNode }) {
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${TONES[tone]}`}>{children}</span>;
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
      return "green";
    case "link_opened":
    case "scheduled":
    case "received":
    case "queued":
    case "running":
    case "pending":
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

export function Notice({ tone = "amber", children }: { tone?: "amber" | "red" | "green" | "blue"; children: ReactNode }) {
  const color = { amber: "bg-amber-50 text-amber-900 border-amber-200", red: "bg-red-50 text-red-900 border-red-200", green: "bg-green-50 text-green-900 border-green-200", blue: "bg-blue-50 text-blue-900 border-blue-200" }[tone];
  return (
    <p role={tone === "red" ? "alert" : "status"} className={`mb-4 rounded-lg border p-3 text-sm ${color}`}>
      {children}
    </p>
  );
}

export function Table({ head, children, empty }: { head: string[]; children: ReactNode; empty?: string }) {
  const rows = Array.isArray(children) ? children.length : children ? 1 : 0;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-gray-200 text-xs uppercase tracking-wide text-gray-500">
            {head.map((h) => (
              <th key={h} className="whitespace-nowrap px-2 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">{children}</tbody>
      </table>
      {rows === 0 ? <p className="p-3 text-sm text-gray-500">{empty ?? "Nothing here yet."}</p> : null}
    </div>
  );
}

export const Cell = ({ children, className = "" }: { children: ReactNode; className?: string }) => <td className={`px-2 py-2 align-top ${className}`}>{children}</td>;

export function Pagination({ page, pageSize, total, href }: { page: number; pageSize: number; total: number; href: (page: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav className="mt-3 flex items-center justify-between text-sm" aria-label="Pages">
      {page > 1 ? (
        <Link href={href(page - 1)} className={ghostClass}>
          Previous
        </Link>
      ) : (
        <span />
      )}
      <span className="text-gray-500">
        Page {page} of {pages} ({total})
      </span>
      {page < pages ? (
        <Link href={href(page + 1)} className={ghostClass}>
          Next
        </Link>
      ) : (
        <span />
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
