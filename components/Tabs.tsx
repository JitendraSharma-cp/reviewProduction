"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

export interface TabItem {
  href: string;
  label: string;
  /** Match the address exactly (for the first tab, whose address is the prefix of all the others). */
  exact?: boolean;
}

/** The row of tabs inside one business. On a narrow screen it scrolls sideways and keeps the current tab in view. */
export function Tabs({ items, label = "Business" }: { items: TabItem[]; label?: string }) {
  const path = usePathname();
  const current = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    current.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [path]);
  return (
    <div className="relative mb-6 border-b border-slate-200">
      <nav className="thin-scroll -mb-px flex gap-1 overflow-x-auto whitespace-nowrap text-sm" aria-label={label}>
        {items.map((item) => {
          const active = item.exact ? path === item.href : path === item.href || path.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              ref={active ? current : undefined}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`shrink-0 border-b-2 px-3.5 py-3 font-medium transition-colors ${active ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800"}`}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
