import type { Metadata } from "next";
import { Shell } from "@/components/Nav";
import { requireAdmin } from "@/lib/auth/session";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Admin", robots: { index: false, follow: false } };

const ITEMS = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/tenants", label: "Businesses" },
  { href: "/admin/events", label: "Events" },
  { href: "/admin/messages", label: "Messages" },
  { href: "/admin/feedback", label: "Private feedback" },
  { href: "/admin/jobs", label: "Jobs" },
  { href: "/admin/audit", label: "Audit log" },
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdmin();
  return (
    <Shell title="Platform admin" items={ITEMS} who={admin.name}>
      {children}
    </Shell>
  );
}
