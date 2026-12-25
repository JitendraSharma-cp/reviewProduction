import type { Metadata } from "next";
import Link from "next/link";
import { Icon, LogoMark } from "@/components/Icons";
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
  const roleLine = viewer.role === "super_admin" ? "Platform administrator" : viewer.role === "owner" ? `Owner of ${viewer.tenantName}` : `Staff at ${viewer.tenantName}`;
  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200/80 bg-white">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3 sm:px-6">
          <LogoMark className="h-8 w-8" />
          <span className="text-sm font-semibold text-slate-900">Feedback Platform</span>
          {mustEnable ? null : (
            <Link href={home} className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50">
              <Icon name="chevright" className="h-4 w-4 rotate-180" />
              Dashboard
            </Link>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-10">
        <h1 className="mb-6 text-2xl font-semibold tracking-tight text-slate-900">Your account</h1>
        {mustEnable || setup2fa ? <Notice tone="amber">Platform administrators must switch on two-step verification before the admin dashboard opens.</Notice> : null}
        <Card title="Who you are">
          <div className="flex items-center gap-4">
            <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-400 to-violet-500 text-base font-semibold text-white" aria-hidden="true">
              {viewer.name.trim().charAt(0).toUpperCase() || "?"}
            </span>
            <div className="min-w-0">
              <p className="truncate text-base font-semibold text-slate-900">{viewer.name}</p>
              <p className="truncate text-sm text-slate-600">{viewer.email}</p>
            </div>
          </div>
          <p className="mt-4 text-sm text-slate-600">
            {roleLine} · Two-step verification: <Badge tone={viewer.twoFactorEnabled ? "green" : "amber"}>{viewer.twoFactorEnabled ? "on" : "off"}</Badge>
          </p>
        </Card>
        <SecurityPanel twoFactorEnabled={viewer.twoFactorEnabled} required={viewer.role === "super_admin"} />
      </main>
    </div>
  );
}
