import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getAppDb } from "@/lib/db/app";
import { findFormSource } from "@/lib/intake/publicForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Share your feedback", robots: { index: false, follow: false } };

export default async function FeedbackForm({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ done?: string; error?: string; field?: string }> }) {
  const { key } = await params;
  const { done, error, field } = await searchParams;
  const form = await findFormSource(getAppDb(), key);
  if (!form) notFound();

  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const input = "mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-base focus:border-gray-900 focus:outline-none";

  return (
    <main className="mx-auto max-w-md p-6">
      <h1 className="text-xl font-semibold">{form.businessName}</h1>
      {done ? (
        <p className="mt-6 rounded-lg bg-green-50 p-4 text-green-900">Thank you. We will send you a short WhatsApp message shortly.</p>
      ) : (
        <>
          <p className="mt-2 text-sm text-gray-600">Enter your WhatsApp number and we will send you one message about your visit.</p>
          {error ? (
            <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-900">
              {error}
            </p>
          ) : null}
          <form method="post" action={`/api/f/${encodeURIComponent(key)}`} className="mt-4 space-y-4">
            <label className="block text-sm font-medium">
              Your name
              <input name="name" required maxLength={80} autoComplete="name" className={input} aria-invalid={field === "name"} />
            </label>
            <label className="block text-sm font-medium">
              WhatsApp number (with country code)
              <input name="phone" required inputMode="tel" autoComplete="tel" placeholder="+91 98765 43210" className={input} aria-invalid={field === "phone"} />
            </label>
            {/* The honeypot: hidden from people, filled in by bots. */}
            <div aria-hidden="true" style={{ position: "absolute", left: "-10000px" }}>
              <label>
                Website
                <input name="website" tabIndex={-1} autoComplete="off" />
              </label>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="consent" required className="mt-1" />
              <span>I agree to receive a WhatsApp message from {form.businessName} about my visit.</span>
            </label>
            {siteKey ? (
              <>
                <div className="cf-turnstile" data-sitekey={siteKey} />
                <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer />
              </>
            ) : null}
            <button type="submit" className="w-full rounded-lg bg-gray-900 px-4 py-3 text-base font-medium text-white">
              Send
            </button>
          </form>
        </>
      )}
    </main>
  );
}
