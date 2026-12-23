import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getViewer } from "@/lib/auth/session";
import { LoginForm } from "./LoginForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Sign in", robots: { index: false, follow: false } };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ accepted?: string; reset?: string }> }) {
  if (await getViewer()) redirect("/");
  const { accepted, reset } = await searchParams;
  return (
    <main className="mx-auto max-w-sm p-6 pt-20">
      <h1 className="text-xl font-semibold">Sign in</h1>
      {accepted ? <p className="mt-4 rounded-lg bg-green-50 p-3 text-sm text-green-900">Your account is ready. Sign in with your new password.</p> : null}
      {reset ? <p className="mt-4 rounded-lg bg-green-50 p-3 text-sm text-green-900">Your password was changed. Sign in with the new one.</p> : null}
      <LoginForm />
      <p className="mt-6 text-xs text-gray-500">Accounts are made by invitation only. Ask your CreatPix contact if you need one.</p>
    </main>
  );
}
