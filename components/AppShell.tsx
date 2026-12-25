"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon, LogoMark, type IconName } from "@/components/Icons";
import { authClient } from "@/lib/auth/client";

export interface ShellItem {
  href: string;
  label: string;
  icon: IconName;
  /** Switched off for this business: shown with a lock, and its page explains how to get it. */
  locked?: boolean;
  /** Active only on this exact address (for a section's first page, whose address is the prefix of the others). */
  exact?: boolean;
}
export interface ShellGroup {
  label?: string;
  items: ShellItem[];
}
export interface ShellBrand {
  title: string;
  subtitle: string;
}
export interface ShellUser {
  name: string;
  detail: string;
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || "?";

function isActive(path: string, item: ShellItem): boolean {
  return item.exact ? path === item.href : path === item.href || path.startsWith(`${item.href}/`);
}

/** The navigation itself: used in the fixed sidebar on a wide screen and inside the drawer on a phone. */
function SidebarContent({ brand, groups, user, onNavigate }: { brand: ShellBrand; groups: ShellGroup[]; user: ShellUser; onNavigate?: () => void }) {
  const path = usePathname();
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);

  async function signOut() {
    setLeaving(true);
    try {
      await authClient.signOut();
    } finally {
      router.replace("/login");
      router.refresh();
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 px-5 pb-5 pt-6">
        <LogoMark />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-white">{brand.title}</p>
          <p className="truncate text-xs text-slate-400">{brand.subtitle}</p>
        </div>
      </div>

      <nav aria-label="Main" className="sidebar-scroll flex-1 space-y-6 overflow-y-auto px-3 pb-4">
        {groups.map((group, index) => (
          <div key={group.label ?? index}>
            {group.label ? <p className="mb-2 px-3 text-[0.6875rem] font-semibold uppercase tracking-wider text-slate-500">{group.label}</p> : null}
            <ul className="space-y-1">
              {group.items.map((item) => {
                const active = isActive(path, item);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      title={item.locked ? "Locked: ask your provider to enable it" : undefined}
                      className={`group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-brand-400 ${
                        active ? "bg-white/10 text-white" : item.locked ? "text-slate-500 hover:bg-white/5 hover:text-slate-300" : "text-slate-300 hover:bg-white/5 hover:text-white"
                      }`}
                    >
                      {active ? <span className="absolute inset-y-2 left-0 w-1 rounded-r-full bg-brand-400" aria-hidden="true" /> : null}
                      <Icon name={item.icon} className={`h-5 w-5 shrink-0 ${active ? "text-brand-300" : "text-slate-400 group-hover:text-slate-200"}`} />
                      <span className="truncate">{item.label}</span>
                      {item.locked ? (
                        <>
                          <Icon name="lock" className="ml-auto h-4 w-4 shrink-0 text-slate-500" />
                          <span className="sr-only"> (locked)</span>
                        </>
                      ) : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-white/10 p-3">
        <div className="flex items-center gap-3 rounded-xl px-2 py-2">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-400 to-violet-500 text-xs font-semibold text-white" aria-hidden="true">
            {initials(user.name)}
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-white">{user.name}</p>
            <p className="truncate text-xs text-slate-400">{user.detail}</p>
          </div>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Link
            href="/account"
            onClick={onNavigate}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-400"
          >
            <Icon name="user" className="h-4 w-4" />
            Account
          </Link>
          <button
            type="button"
            onClick={signOut}
            disabled={leaving}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-400 disabled:opacity-60"
          >
            <Icon name="logout" className="h-4 w-4" />
            {leaving ? "Signing out" : "Sign out"}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * The frame of both dashboards. On a wide screen the sidebar is fixed on the left. On a phone or tablet it becomes a slim top
 * bar and the same navigation slides in as a drawer: it closes on Escape, on a tap outside, and when a link is chosen, and the
 * page behind it does not scroll while it is open.
 */
export function AppShell({ brand, groups, user, children }: { brand: ShellBrand; groups: ShellGroup[]; user: ShellUser; children: ReactNode }) {
  const path = usePathname();
  // The drawer is open for the page it was opened on, so going to another page (a link, or Back) closes it without an effect.
  const [openPath, setOpenPath] = useState<string | null>(null);
  const open = openPath === path;
  const menuButton = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpenPath(null), []);

  useEffect(() => {
    if (!open) return;
    const button = menuButton.current;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    drawer.current?.querySelector<HTMLElement>("a, button")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenPath(null);
      if (event.key === "Tab" && drawer.current) {
        // Keep Tab inside the drawer while it is open.
        const focusable = Array.from(drawer.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled])"));
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener("keydown", onKey);
      button?.focus();
    };
  }, [open]);

  return (
    <div className="min-h-screen lg:pl-72">
      <a href="#content" className="sr-only z-[60] rounded-lg bg-white px-4 py-2 text-sm font-medium text-slate-900 shadow-pop focus:not-sr-only focus:fixed focus:left-4 focus:top-4">
        Skip to content
      </a>

      <aside className="fixed inset-y-0 left-0 z-40 hidden w-72 bg-ink-900 lg:block" aria-label="Sidebar">
        <SidebarContent brand={brand} groups={groups} user={user} />
      </aside>

      <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-slate-200/80 bg-white/85 px-4 py-3 backdrop-blur supports-[backdrop-filter]:bg-white/70 lg:hidden">
        <button
          ref={menuButton}
          type="button"
          onClick={() => setOpenPath(path)}
          aria-label="Open menu"
          aria-expanded={open}
          aria-controls="mobile-menu"
          className="-ml-1.5 inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-700 transition hover:bg-slate-100 active:bg-slate-200"
        >
          <Icon name="menu" className="h-6 w-6" />
        </button>
        <LogoMark className="h-8 w-8" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-slate-900">{brand.title}</p>
          <p className="truncate text-xs text-slate-500">{brand.subtitle}</p>
        </div>
        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-400 to-violet-500 text-xs font-semibold text-white" aria-hidden="true">
          {initials(user.name)}
        </span>
      </header>

      {open ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button type="button" aria-label="Close menu" onClick={close} className="absolute inset-0 h-full w-full animate-fade-in cursor-default bg-ink-950/60 backdrop-blur-[2px]" tabIndex={-1} />
          <div ref={drawer} id="mobile-menu" role="dialog" aria-modal="true" aria-label="Menu" className="absolute inset-y-0 left-0 w-[85%] max-w-xs animate-drawer-in bg-ink-900 shadow-pop">
            <button type="button" onClick={close} aria-label="Close menu" className="absolute right-3 top-4 inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-300 transition hover:bg-white/10 hover:text-white">
              <Icon name="x" className="h-5 w-5" />
            </button>
            <SidebarContent brand={brand} groups={groups} user={user} onNavigate={close} />
          </div>
        </div>
      ) : null}

      <main id="content" className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
        {children}
      </main>
    </div>
  );
}
