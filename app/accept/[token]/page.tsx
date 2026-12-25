import type { Metadata } from "next";
import { AuthLayout } from "@/components/AuthLayout";
import { Notice } from "@/components/ui";
import { getAppDb } from "@/lib/db/app";
import { peekInvite } from "@/lib/auth/invites";
import { AcceptForm } from "./AcceptForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Set your password", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function AcceptPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const info = await peekInvite(getAppDb(), token);
  if (!info) {
    return (
      <AuthLayout title="Link not valid">
        <Notice tone="amber">This link is not valid, has expired, or was already used. Ask for a new one.</Notice>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout
      title={info.kind === "invite" ? "Welcome" : "Choose a new password"}
      subtitle={info.kind === "invite" ? (info.tenantName ? `You are joining ${info.tenantName} as ${info.role}.` : "You are being set up as a platform administrator.") : `For ${info.email}.`}
    >
      <AcceptForm token={token} email={info.email} askName={info.kind === "invite"} />
    </AuthLayout>
  );
}
