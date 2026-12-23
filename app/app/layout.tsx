import type { Metadata } from "next";
import { Shell } from "@/components/Nav";
import { requireTenantUser } from "@/lib/auth/session";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Dashboard", robots: { index: false, follow: false } };

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireTenantUser();
  const items = [
    { href: "/app", label: "Home" },
    { href: "/app/requests", label: "Customers" },
    { href: "/app/feedback", label: "Private feedback" },
    { href: "/app/add", label: "Add customer" },
    ...(user.role === "owner"
      ? [
          { href: "/app/import", label: "Import file" },
          { href: "/app/share", label: "QR and link" },
          { href: "/app/sheet", label: "Google Sheet" },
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
