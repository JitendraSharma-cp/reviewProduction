import type { Metadata } from "next";
import { headers } from "next/headers";
import { after } from "next/server";
import { FeedbackFormView, GoogleCard } from "@/components/FeedbackFormView";
import { Icon } from "@/components/Icons";
import { PublicShell } from "@/components/PublicShell";
import { ensureQuickMessages } from "@/lib/ai/quick";
import { getAppDb } from "@/lib/db/app";
import { resolveForm } from "@/lib/form";
import { BOT_PATTERN, loadLink, recordPrivateOpen } from "@/lib/links";
import { log } from "@/lib/log";
import { clientKey, hit } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tell us privately", robots: { index: false, follow: false }, referrer: "no-referrer" };

/** Statuses of a message that has gone out, so the form is open. */
const READY = ["sent", "link_opened", "escalated"];

function Message({ title, body, ok = false, children }: { title: string; body: string; ok?: boolean; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-3xl border border-slate-200/80 bg-white p-6 text-center shadow-pop">
        <span className={`mx-auto inline-flex h-12 w-12 items-center justify-center rounded-full ${ok ? "bg-emerald-50 text-emerald-600" : "bg-slate-100 text-slate-500"}`}>
          <Icon name={ok ? "checkcircle" : "info"} className="h-6 w-6" />
        </span>
        <h2 className="mt-4 text-lg font-semibold text-slate-900">{title}</h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">{body}</p>
      </div>
      {children}
    </div>
  );
}

export default async function PrivateFeedback({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ done?: string; error?: string }> }) {
  const { token } = await params;
  const { done, error } = await searchParams;
  const db = getAppDb();
  const link = await loadLink(db, token);

  if (!link) {
    return (
      <PublicShell business="Feedback">
        <Message title="Link not valid" body="This link is not valid or has expired." />
      </PublicShell>
    );
  }

  const view = resolveForm(link.formConfig, link.businessType, link.aiQuick, { name: link.nameKnown ? link.customerName : "", business: link.business, service: link.service });
  const googleHref = link.googlePlaceId ? `/r/${encodeURIComponent(token)}` : null;
  const shell = (children: React.ReactNode) => (
    <PublicShell business={link.business} accentId={view.accentId}>
      {children}
    </PublicShell>
  );

  // Note that the customer opened this page (not the reload after sending). The visitor is read now; the write happens
  // after the page is sent.
  if (!done && !error && [...READY, "resolved"].includes(link.status)) {
    const requestHeaders = await headers();
    if (!BOT_PATTERN.test(requestHeaders.get("user-agent") ?? "")) {
      const visitor = clientKey(new Request("http://local", { headers: requestHeaders }));
      after(async () => {
        try {
          if ((await hit(db, `private-open:${visitor}`, 30, 60 * 60)).allowed) await recordPrivateOpen(db, link.tenantId, link.requestId);
        } catch (failure) {
          log("error", "private page open not recorded", { error: failure instanceof Error ? failure.message : String(failure) });
        }
      });
    }
  }

  if (link.status === "resolved") {
    return shell(
      <Message ok title="This has been handled" body="Your earlier message has been marked resolved. For anything new, please contact us directly.">
        {view.showGoogle && googleHref ? <GoogleCard view={view} href={googleHref} /> : null}
      </Message>
    );
  }
  if (!READY.includes(link.status)) return shell(<Message title="Not ready yet" body="This link is not ready yet. Please try again in a moment." />);
  if (done || link.status === "escalated") return shell(<Message ok title={view.thankTitle} body={view.thankBody} />);

  // The AI's one-tap messages were not ready this time; prepare them for the next visitor.
  if (!link.formConfig.quickMessages?.length && link.aiQuick?.forType !== link.businessType) {
    after(() => ensureQuickMessages(db, link.tenantId).catch((failure) => log("warn", "quick messages not prepared", { error: failure instanceof Error ? failure.message : String(failure) })));
  }

  return shell(<FeedbackFormView view={view} action={`/api/p/${encodeURIComponent(token)}`} error={error} googleHref={googleHref} />);
}
