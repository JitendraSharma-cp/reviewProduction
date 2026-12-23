import type { Metadata } from "next";
import Link from "next/link";
import { requireViewer } from "@/lib/auth/session";
import { Badge, Card, Notice } from "@/components/ui";
import { SecurityPanel } from "./SecurityPanel";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your account", robots: { index: false, follow: false } };

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ setup2fa?: string }> }) {
  const viewer = await requireViewer();
  const { setup2fa } = await searchParams;
  const home = viewer.role === "super_admin" ? "/admin" : "/app";
  const mustEnable = viewer.role === "super_admin" && !viewer.twoFactorEnabled;
  return (
    <main className="mx-auto max-w-lg p-6">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-semibold">Your account</h1>
        {mustEnable ? null : (
          <Link href={home} className="text-sm underline">
            Back to the dashboard
          </Link>
        )}
      </div>
      {mustEnable || setup2fa ? <Notice tone="amber">Platform administrators must switch on two-step verification before the admin dashboard opens.</Notice> : null}
      <Card title="Who you are">
        <p className="text-sm">{viewer.name}</p>
        <p className="text-sm text-gray-600">{viewer.email}</p>
        <p className="mt-2 text-sm text-gray-600">
          {viewer.role === "super_admin" ? "Platform administrator" : viewer.role === "owner" ? `Owner of ${viewer.tenantName}` : `Staff at ${viewer.tenantName}`} · Two-step verification: <Badge tone={viewer.twoFactorEnabled ? "green" : "amber"}>{viewer.twoFactorEnabled ? "on" : "off"}</Badge>
        </p>
      </Card>
      <SecurityPanel twoFactorEnabled={viewer.twoFactorEnabled} required={viewer.role === "super_admin"} />
    </main>
  );
}
