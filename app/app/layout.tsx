import type { Metadata } from "next";
import { Shell } from "@/components/Nav";
import { requireTenantUser } from "@/lib/auth/session";
import { featureAccess } from "@/lib/dashboard/context";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Dashboard", robots: { index: false, follow: false } };

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireTenantUser();
  const access = await featureAccess(user.db, user.tenantId);
  const items = [
    { href: "/app", label: "Home" },
    { href: "/app/requests", label: "Customers" },
    { href: "/app/feedback", label: "Private feedback" },
    { href: "/app/add", label: "Add customer", locked: !access.quick_add },
    ...(user.role === "owner"
      ? [
          { href: "/app/import", label: "Import file", locked: !access.csv },
          { href: "/app/share", label: "QR and link", locked: !access.qr_form },
          { href: "/app/sheet", label: "Google Sheet", locked: !access.sheet },
          { href: "/app/settings", label: "Settings" },
        ]
      : []),
  ];
  return (
    <Shell title={user.tenantName} items={items} who={user.name}>
      {children}
    </Shell>
  );
}
