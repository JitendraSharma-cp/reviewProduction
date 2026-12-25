import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthLayout } from "@/components/AuthLayout";
import { Notice } from "@/components/ui";
import { getViewer } from "@/lib/auth/session";
import { LoginForm } from "./LoginForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Sign in", robots: { index: false, follow: false } };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ accepted?: string; reset?: string }> }) {
  if (await getViewer()) redirect("/");
  const { accepted, reset } = await searchParams;
  return (
    <AuthLayout title="Welcome back" subtitle="Sign in to your dashboard." footer="Accounts are made by invitation only. Ask your CreatPix contact if you need one.">
      {accepted ? <Notice tone="green">Your account is ready. Sign in with your new password.</Notice> : null}
      {reset ? <Notice tone="green">Your password was changed. Sign in with the new one.</Notice> : null}
      <LoginForm />
    </AuthLayout>
  );
}
