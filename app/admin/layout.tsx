import type { Metadata } from "next";
import { Shell, type ShellGroup } from "@/components/Nav";
import { requireAdmin } from "@/lib/auth/session";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Admin", robots: { index: false, follow: false } };

const GROUPS: ShellGroup[] = [
  {
    label: "Platform",
    items: [
      { href: "/admin", label: "Overview", icon: "activity", exact: true },
      { href: "/admin/tenants", label: "Businesses", icon: "building" },
      { href: "/admin/ai", label: "AI service", icon: "sparkles" },
      { href: "/admin/admins", label: "Super admins", icon: "shieldcheck" },
    ],
  },
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdmin();
  return (
    <Shell brand={{ title: "Feedback Platform", subtitle: "Platform admin" }} groups={GROUPS} user={{ name: admin.name, detail: "Super admin" }}>
      {children}
    </Shell>
  );
}
