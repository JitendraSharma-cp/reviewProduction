import Link from "next/link";
import type { ReactNode } from "react";

export interface NavItem {
  href: string;
  label: string;
  /** Switched off for this business: shown with a lock, and its page explains how to get it. */
  locked?: boolean;
}

/** The top bar shared by both dashboards. */
export function Shell({ title, items, who, children }: { title: string; items: NavItem[]; who: string; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-gray-50">
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <span className="font-semibold">{title}</span>
          <nav className="flex flex-1 flex-wrap gap-x-4 gap-y-1 text-sm" aria-label="Main">
            {items.map((item) => (
              <Link key={item.href} href={item.href} className="text-gray-700 hover:text-gray-950 hover:underline">
                {item.label}
                {item.locked ? (
                  <span className="ml-1 text-xs text-gray-400" title="Locked: ask your provider to enable it">
                    <span aria-hidden>&#128274;</span>
                    <span className="sr-only"> (locked)</span>
                  </span>
                ) : null}
              </Link>
            ))}
          </nav>
          <Link href="/account" className="text-sm text-gray-600 hover:underline">
            {who}
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}
