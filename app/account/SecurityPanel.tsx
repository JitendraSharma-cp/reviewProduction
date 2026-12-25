"use client";

import QRCode from "qrcode";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/lib/auth/client";
import { buttonClass, Card, ghostClass, inputClass, Notice } from "@/components/ui";

export function SecurityPanel({ twoFactorEnabled, required }: { twoFactorEnabled: boolean; required: boolean }) {
  const router = useRouter();
  const [message, setMessage] = useState<{ tone: "green" | "red"; text: string } | null>(null);
  const [setup, setSetup] = useState<{ qr: string; secretUri: string; codes: string[] } | null>(null);
  const [busy, setBusy] = useState(false);

  const say = (tone: "green" | "red", text: string) => setMessage({ tone, text });

  async function start(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    const password = String(new FormData(event.currentTarget).get("password"));
    const { data, error } = await authClient.twoFactor.enable({ password, method: "totp" });
    setBusy(false);
    if (error || !data || data.method !== "totp") return say("red", "That password is not right.");
    setSetup({ qr: await QRCode.toDataURL(data.totpURI, { margin: 1, width: 220 }), secretUri: data.totpURI, codes: data.backupCodes });
  }

  async function confirm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const code = String(new FormData(event.currentTarget).get("code")).replace(/\s/g, "");
    const { error } = await authClient.twoFactor.verifyTotp({ code });
    setBusy(false);
    if (error) return say("red", "That code is not right. Check the time on your phone and try the next code.");
    say("green", "Two-step verification is on.");
    setSetup(null);
    router.refresh();
  }

  async function disable(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const { error } = await authClient.twoFactor.disable({ password: String(new FormData(event.currentTarget).get("password")) });
    setBusy(false);
    if (error) return say("red", "That password is not right.");
    say("green", "Two-step verification is off.");
    router.refresh();
  }

  async function changePassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const form = new FormData(event.currentTarget);
    const next = String(form.get("next"));
    if (next.length < 12) {
      setBusy(false);
      return say("red", "Use at least 12 characters.");
    }
    const { error } = await authClient.changePassword({ currentPassword: String(form.get("current")), newPassword: next, revokeOtherSessions: true });
    setBusy(false);
    if (error) return say("red", error.status === 429 ? "Too many tries. Please wait a few minutes." : "The current password is not right, or the new one is too weak.");
    (event.target as HTMLFormElement).reset();
    say("green", "Password changed. Your other devices were signed out.");
  }

  async function signOut() {
    await authClient.signOut();
    router.replace("/login");
  }

  return (
    <>
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}

      <Card title="Two-step verification">
        {setup ? (
          <div className="space-y-4">
            <p className="text-sm">Scan this with an authenticator app (Google Authenticator, Microsoft Authenticator, Authy, 1Password), then type the 6-digit code it shows.</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={setup.qr} alt="QR code for your authenticator app" width={220} height={220} className="rounded-xl border border-slate-200 bg-white p-2" />
            <details className="text-xs text-gray-600">
              <summary className="cursor-pointer">Cannot scan? Show the setup key</summary>
              <code className="mt-1 block break-all">{new URL(setup.secretUri).searchParams.get("secret")}</code>
            </details>
            <div>
              <p className="text-sm font-medium">Backup codes: keep these somewhere safe. Each works once if you lose your phone.</p>
              <pre className="mt-2 rounded-xl bg-slate-50 p-3 font-mono text-sm">{setup.codes.join("\n")}</pre>
            </div>
            <form onSubmit={confirm} className="space-y-3">
              <label className="block text-sm font-medium">
                Code from the app
                <input name="code" required inputMode="numeric" autoComplete="one-time-code" className={inputClass} />
              </label>
              <button type="submit" disabled={busy} className={buttonClass}>
                Turn on
              </button>
            </form>
          </div>
        ) : twoFactorEnabled ? (
          required ? (
            <p className="text-sm text-gray-600">Required for administrators, so it cannot be turned off here.</p>
          ) : (
            <form onSubmit={disable} className="space-y-3">
              <label className="block text-sm font-medium">
                Your password
                <input name="password" type="password" required autoComplete="current-password" className={inputClass} />
              </label>
              <button type="submit" disabled={busy} className={ghostClass}>
                Turn off
              </button>
            </form>
          )
        ) : (
          <form onSubmit={start} className="space-y-3">
            <p className="text-sm text-gray-600">Adds a code from your phone to every sign-in.</p>
            <label className="block text-sm font-medium">
              Your password
              <input name="password" type="password" required autoComplete="current-password" className={inputClass} />
            </label>
            <button type="submit" disabled={busy} className={buttonClass}>
              Set up
            </button>
          </form>
        )}
      </Card>

      <Card title="Change password">
        <form onSubmit={changePassword} className="space-y-3">
          <label className="block text-sm font-medium">
            Current password
            <input name="current" type="password" required autoComplete="current-password" className={inputClass} />
          </label>
          <label className="block text-sm font-medium">
            New password (at least 12 characters)
            <input name="next" type="password" required minLength={12} maxLength={128} autoComplete="new-password" className={inputClass} />
          </label>
          <button type="submit" disabled={busy} className={buttonClass}>
            Change password
          </button>
        </form>
      </Card>

      <button type="button" onClick={signOut} className={`${ghostClass} w-full sm:w-auto`}>
        Sign out
      </button>
    </>
  );
}
