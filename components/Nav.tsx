import Link from "next/link";
import type { ReactNode } from "react";

export interface NavItem {
  href: string;
  label: string;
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
