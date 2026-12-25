import type { Metadata } from "next";
import { Shell, type ShellGroup } from "@/components/Nav";
import { requireTenantUser } from "@/lib/auth/session";
import { featureAccess } from "@/lib/dashboard/context";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Dashboard", robots: { index: false, follow: false } };

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireTenantUser();
  const access = await featureAccess(user.db, user.tenantId);
  const owner = user.role === "owner";
  const groups: ShellGroup[] = [
    {
      label: "Your customers",
      items: [
        { href: "/app", label: "Home", icon: "home", exact: true },
        { href: "/app/requests", label: "Customers", icon: "users" },
        { href: "/app/feedback", label: "Private feedback", icon: "inbox" },
      ],
    },
    {
      label: "Bring customers in",
      items: [
        { href: "/app/add", label: "Add customer", icon: "userplus", locked: !access.quick_add },
        ...(owner
          ? [
              { href: "/app/import", label: "Import file", icon: "upload" as const, locked: !access.csv },
              { href: "/app/sheet", label: "Google Sheet", icon: "sheet" as const, locked: !access.sheet },
            ]
          : []),
      ],
    },
    ...(owner ? [{ label: "Account", items: [{ href: "/app/settings", label: "Settings", icon: "settings" as const }] }] : []),
  ];
  return (
    <Shell brand={{ title: user.tenantName, subtitle: owner ? "Owner dashboard" : "Staff dashboard" }} groups={groups} user={{ name: user.name, detail: owner ? "Owner" : "Staff" }}>
      {children}
    </Shell>
  );
}
