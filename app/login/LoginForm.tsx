"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/lib/auth/client";
import { buttonClass, inputClass, Notice } from "@/components/ui";

type Step = "password" | "code" | "backup";

export function LoginForm() {
  const router = useRouter();
  const [step, setStep] = useState<Step>("password");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      if (step === "password") {
        const { data, error: failure } = await authClient.signIn.email({ email: String(form.get("email")).trim(), password: String(form.get("password")) });
        if (failure) setError(failure.status === 429 ? "Too many attempts. Please wait a few minutes." : "The email or password is not right.");
        else if ((data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) setStep("code");
        else router.replace("/");
      } else {
        const code = String(form.get("code")).replace(/\s/g, "");
        const { error: failure } = step === "code" ? await authClient.twoFactor.verifyTotp({ code }) : await authClient.twoFactor.verifyBackupCode({ code });
        if (failure) setError(failure.status === 429 ? "Too many attempts. Please wait a few minutes." : "That code is not right.");
        else router.replace("/");
      }
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {error ? <Notice tone="red">{error}</Notice> : null}
      {step === "password" ? (
        <>
          <label className="block text-sm font-medium text-slate-800">
            Email
            <input name="email" type="email" required autoComplete="username" className={inputClass} />
          </label>
          <label className="block text-sm font-medium text-slate-800">
            Password
            <input name="password" type="password" required autoComplete="current-password" className={inputClass} />
          </label>
        </>
      ) : (
        <label className="block text-sm font-medium text-slate-800">
          {step === "code" ? "Code from your authenticator app" : "One of your backup codes"}
          <input name="code" required autoComplete="one-time-code" inputMode={step === "code" ? "numeric" : "text"} autoFocus className={`${inputClass} text-center text-lg tracking-widest`} />
        </label>
      )}
      <button type="submit" disabled={busy} className={`${buttonClass} w-full`}>
        {busy ? "Please wait..." : step === "password" ? "Continue" : "Sign in"}
      </button>
      {step !== "password" ? (
        <button type="button" onClick={() => { setError(""); setStep(step === "code" ? "backup" : "code"); }} className="w-full text-center text-sm font-medium text-brand-700 hover:text-brand-800 hover:underline">
          {step === "code" ? "Use a backup code instead" : "Use the authenticator app instead"}
        </button>
      ) : null}
    </form>
  );
}
