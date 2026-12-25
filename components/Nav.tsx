import type { ReactNode } from "react";
import { AppShell, type ShellBrand, type ShellGroup, type ShellUser } from "@/components/AppShell";

export type { ShellGroup, ShellItem } from "@/components/AppShell";

/** The frame shared by both dashboards: a sidebar on a wide screen, a top bar and a drawer on a phone. */
export function Shell({ brand, groups, user, children }: { brand: ShellBrand; groups: ShellGroup[]; user: ShellUser; children: ReactNode }) {
  return (
    <AppShell brand={brand} groups={groups} user={user}>
      {children}
    </AppShell>
  );
}
