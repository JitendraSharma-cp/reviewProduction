import type { Metadata } from "next";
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
      <main className="mx-auto max-w-sm p-6 pt-20">
        <h1 className="text-xl font-semibold">Link not valid</h1>
        <p className="mt-4 rounded-lg bg-gray-50 p-4 text-sm">This link is not valid, has expired, or was already used. Ask for a new one.</p>
      </main>
    );
  }
  return (
    <main className="mx-auto max-w-sm p-6 pt-20">
      <h1 className="text-xl font-semibold">{info.kind === "invite" ? "Welcome" : "Choose a new password"}</h1>
      <p className="mt-2 text-sm text-gray-600">
        {info.kind === "invite" ? (info.tenantName ? `You are joining ${info.tenantName} as ${info.role}.` : "You are being set up as a platform administrator.") : `For ${info.email}.`}
      </p>
      <AcceptForm token={token} email={info.email} askName={info.kind === "invite"} />
    </main>
  );
}
