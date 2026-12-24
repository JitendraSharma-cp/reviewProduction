"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export interface TabItem {
  href: string;
  label: string;
  /** Match the address exactly (for the first tab, whose address is the prefix of all the others). */
  exact?: boolean;
}

/** The row of tabs inside one business. */
export function Tabs({ items }: { items: TabItem[] }) {
  const path = usePathname();
  return (
    <nav className="mb-5 flex flex-wrap gap-1 border-b border-gray-200 text-sm" aria-label="Business">
      {items.map((item) => {
        const active = item.exact ? path === item.href : path === item.href || path.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 ${active ? "border-gray-900 font-semibold text-gray-950" : "border-transparent text-gray-600 hover:text-gray-950"}`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
