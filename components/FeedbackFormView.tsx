"use client";

import { useState } from "react";
import { Icon } from "@/components/Icons";
import { accentOf, type FormView } from "@/lib/form";

/**
 * The private feedback form itself: one-tap messages, a box to write in, and a card for a Google review. The customer's
 * page and the live preview in Settings both draw it, so what the owner sees is what the customer gets. It posts as a
 * plain form, so it works even if the script never loads (only the one-tap messages need it).
 */
export function FeedbackFormView({ view, action, error, googleHref, preview = false }: { view: FormView; action?: string; error?: string; googleHref?: string | null; preview?: boolean }) {
  const [note, setNote] = useState("");
  const accent = accentOf(view.accentId);
  // A tap fills the box; a tap after typing adds to what was typed.
  const pick = (message: string) => setNote((current) => (!current.trim() || view.quickMessages.includes(current.trim()) ? message : `${current.trim()} ${message}`.slice(0, 500)));

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-pop">
        <h2 className="text-lg font-semibold leading-7 tracking-tight text-slate-900">{view.heading}</h2>
        <p className="mt-1 text-sm leading-6 text-slate-600">{view.intro}</p>
        {error ? (
          <p role="alert" className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
            {error}
          </p>
        ) : null}
        <form method="post" action={action} onSubmit={preview ? (event) => event.preventDefault() : undefined} className="mt-4">
          <div role="group" aria-label="Quick messages" className="flex flex-wrap gap-2">
            {view.quickMessages.map((message) => (
              <button
                key={message}
                type="button"
                onClick={() => pick(message)}
                aria-pressed={note.includes(message)}
                className={`rounded-full border px-3.5 py-2 text-left text-sm font-medium transition ${note.includes(message) ? "border-slate-900 bg-slate-900 text-white" : `border-slate-300 bg-white text-slate-700 ${accent.chip}`}`}
              >
                {message}
              </button>
            ))}
          </div>
          <textarea
            name="note"
            required
            maxLength={500}
            rows={5}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder={view.placeholder}
            aria-label="Your message"
            className={`mt-3 block w-full resize-none rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900 shadow-sm placeholder:text-slate-400 focus:outline-none focus:ring-4 ${accent.field}`}
          />
          <p className="mt-1 text-right text-xs text-slate-400" aria-hidden="true">
            {note.length}/500
          </p>
          {/* The honeypot: hidden from people, filled in by bots. */}
          <div aria-hidden="true" style={{ position: "absolute", left: "-10000px" }}>
            <label>
              Website
              <input name="website" tabIndex={-1} autoComplete="off" />
            </label>
          </div>
          <button type="submit" className={`mt-2 inline-flex w-full items-center justify-center gap-2 rounded-2xl px-5 py-3.5 text-base font-semibold text-white shadow-sm transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${accent.button}`}>
            <Icon name="send" className="h-4 w-4" />
            {view.submitLabel}
          </button>
        </form>
      </div>
      {view.showGoogle && googleHref ? <GoogleCard view={view} href={googleHref} preview={preview} /> : null}
    </div>
  );
}

/** "Found our service amazing? Rate us on Google." Offered to everyone who reaches the page. */
export function GoogleCard({ view, href, preview = false }: { view: FormView; href: string; preview?: boolean }) {
  return (
    <div className="rounded-3xl border border-slate-200/80 bg-white p-5 text-center shadow-card">
      <p className="flex justify-center gap-0.5 text-amber-400" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((n) => (
          <Icon key={n} name="star" className="h-5 w-5" fill="currentColor" />
        ))}
      </p>
      <p className="mt-2 text-sm font-medium text-slate-800">{view.googleText}</p>
      <a
        href={href}
        onClick={preview ? (event) => event.preventDefault() : undefined}
        className={`mt-3 inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold transition hover:bg-slate-50 ${accentOf(view.accentId).link}`}
      >
        {view.googleButton}
        <Icon name="external" className="h-4 w-4" />
      </a>
    </div>
  );
}
