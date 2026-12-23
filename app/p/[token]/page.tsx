import type { Metadata } from "next";
import { DEFAULT_CHIPS } from "@/lib/ai/analysis";
import { getAppDb } from "@/lib/db/app";
import { loadLink } from "@/lib/links";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tell us privately", robots: { index: false, follow: false }, referrer: "no-referrer" };

const READY = ["sent", "link_opened", "escalated"];

function Message({ title, body }: { title: string; body: string }) {
  return (
    <main className="mx-auto max-w-md p-6">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="mt-4 rounded-lg bg-gray-50 p-4 text-gray-800">{body}</p>
    </main>
  );
}

export default async function PrivateFeedback({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ done?: string; error?: string }> }) {
  const { token } = await params;
  const { done, error } = await searchParams;
  const link = await loadLink(getAppDb(), token);

  if (!link) return <Message title="Link not valid" body="This link is not valid or has expired." />;
  if (!READY.includes(link.status)) return <Message title="Not ready yet" body="This link is not ready yet. Please try again in a moment." />;
  if (done || link.status === "escalated") return <Message title="Thank you" body={`Thank you, ${link.customerName}. ${link.business} has your feedback and will look into it.`} />;

  const input = "mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-base focus:border-gray-900 focus:outline-none";
  return (
    <main className="mx-auto max-w-md p-6">
      <h1 className="text-xl font-semibold">{link.business}</h1>
      <p className="mt-2 text-sm text-gray-600">Sorry your visit was not right. Tell us what happened. Only the team at {link.business} will read this.</p>
      {error ? (
        <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-900">
          {error}
        </p>
      ) : null}
      <form method="post" action={`/api/p/${encodeURIComponent(token)}`} className="mt-4 space-y-4">
        <fieldset>
          <legend className="text-sm font-medium">What went wrong?</legend>
          <div className="mt-2 space-y-2">
            {DEFAULT_CHIPS.map((chip) => (
              <label key={chip} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="chips" value={chip} />
                {chip}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="block text-sm font-medium">
          Anything else? (optional)
          <textarea name="note" maxLength={500} rows={4} className={input} />
        </label>
        {/* The honeypot: hidden from people, filled in by bots. */}
        <div aria-hidden="true" style={{ position: "absolute", left: "-10000px" }}>
          <label>
            Website
            <input name="website" tabIndex={-1} autoComplete="off" />
          </label>
        </div>
        <button type="submit" className="w-full rounded-lg bg-gray-900 px-4 py-3 text-base font-medium text-white">
          Send privately
        </button>
      </form>
    </main>
  );
}
