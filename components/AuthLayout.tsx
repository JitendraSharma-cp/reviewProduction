import type { ReactNode } from "react";
import { Icon, LogoMark, type IconName } from "@/components/Icons";

const POINTS: Array<{ icon: IconName; text: string }> = [
  { icon: "send", text: "A WhatsApp message asks happy customers for a Google review, after the delay you choose." },
  { icon: "inbox", text: "Unhappy customers tell you privately first, with a summary and a suggested reply." },
  { icon: "shieldcheck", text: "Every business is kept apart, and every action is recorded." },
];

/** The frame of the sign-in, invitation and password pages: a brand panel on a wide screen, just the form on a phone. */
export function AuthLayout({ title, subtitle, children, footer }: { title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="grid grid-cols-1 min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-ink-900 p-12 text-white lg:flex xl:p-16">
        <div className="pointer-events-none absolute -left-24 -top-24 h-96 w-96 rounded-full bg-brand-600/30 blur-3xl" aria-hidden="true" />
        <div className="pointer-events-none absolute -bottom-32 right-0 h-96 w-96 rounded-full bg-violet-600/25 blur-3xl" aria-hidden="true" />
        <div className="relative flex items-center gap-3">
          <LogoMark className="h-10 w-10" />
          <span className="text-lg font-semibold tracking-tight">Feedback Platform</span>
        </div>
        <div className="relative max-w-md">
          <h2 className="text-4xl font-semibold leading-tight tracking-tight">More good reviews. Quiet fixes for the rest.</h2>
          <ul className="mt-10 space-y-5">
            {POINTS.map((point) => (
              <li key={point.icon} className="flex gap-4 text-sm leading-6 text-slate-300">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10 text-brand-300">
                  <Icon name={point.icon} className="h-5 w-5" />
                </span>
                <span className="pt-1">{point.text}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-slate-500">By CreatPix Infotech</p>
      </aside>

      <main className="flex items-center justify-center px-5 py-10 sm:px-10">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <LogoMark />
            <span className="text-base font-semibold tracking-tight text-slate-900">Feedback Platform</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
          {subtitle ? <p className="mt-2 text-sm leading-6 text-slate-600">{subtitle}</p> : null}
          <div className="mt-6">{children}</div>
          {footer ? <div className="mt-8 text-xs leading-5 text-slate-500">{footer}</div> : null}
        </div>
      </main>
    </div>
  );
}
