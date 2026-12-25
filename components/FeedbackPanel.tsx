import { resolveAction } from "@/app/app/actions";
import { Icon } from "@/components/Icons";
import { LocalTime } from "@/components/LocalTime";
import { QuickAction } from "@/components/QuickAction";
import { Badge, ghostClass, statusTone } from "@/components/ui";
import type { FeedbackRow } from "@/lib/dashboard/queries";
import { isoTime } from "@/lib/dates";

const GONE = ["sent", "delivered", "read"];

/** One private message: what they wrote, the summary, what was sent back, and marking it resolved. */
export function FeedbackPanel({ feedback: f, owner }: { feedback: FeedbackRow; owner: boolean }) {
  const resolvedAt = isoTime(f.resolvedAt);
  const followupGone = GONE.includes(f.followupStatus ?? "");
  const byAi = f.aiSource && f.aiSource !== "rule-based";
  const whatsApp = `https://wa.me/${f.phone}${f.reply && !f.replyText ? `?text=${encodeURIComponent(f.reply)}` : ""}`;

  return (
    <div className="space-y-4 text-sm">
      {f.note ? (
        <p className="w-fit max-w-full whitespace-pre-wrap break-words rounded-2xl rounded-tl-md bg-slate-100 px-4 py-3 text-slate-800">{f.note}</p>
      ) : (
        <p className="text-slate-500">They did not write a message.</p>
      )}

      <div className="rounded-xl border border-brand-100 bg-brand-50/50 p-4">
        <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-brand-700">
          <Icon name="sparkles" className="h-4 w-4" />
          {byAi ? "AI summary" : "Summary"}
        </p>
        <p className="mt-1 text-slate-800">{f.summary ?? "The summary is being written."}</p>
      </div>

      {f.replyText ? (
        <div>
          <p className="mb-1.5 flex flex-wrap items-center justify-end gap-2 text-xs font-medium text-slate-500">
            Sent to the customer automatically
            {f.replyStatus ? <Badge tone={statusTone(f.replyStatus)}>{f.replyStatus}</Badge> : null}
          </p>
          <p className="ml-auto w-fit max-w-full whitespace-pre-wrap break-words rounded-2xl rounded-tr-md bg-emerald-100 px-4 py-3 text-emerald-950">{f.replyText}</p>
        </div>
      ) : f.replyQueued ? (
        <p className="flex items-center gap-2 text-slate-600">
          <Icon name="clock" className="h-4 w-4 shrink-0 text-slate-400" />
          An automatic apology is on its way to them.
        </p>
      ) : (
        <div className="space-y-2">
          {f.replyNote ? (
            <p className="flex items-start gap-2 text-slate-600">
              <Icon name="info" className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
              <span>No automatic reply was sent. {f.replyNote}</span>
            </p>
          ) : null}
          {f.reply && !resolvedAt ? (
            <div className="rounded-xl border border-slate-200 p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Suggested reply</p>
              <p className="mt-1 whitespace-pre-wrap text-slate-800">{f.reply}</p>
            </div>
          ) : null}
        </div>
      )}

      {resolvedAt ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">
          <p className="flex items-center gap-2 font-medium">
            <Icon name="checkcircle" className="h-4 w-4 shrink-0" />
            <span>
              Resolved on <LocalTime value={resolvedAt} />
            </span>
          </p>
          {followupGone ? (
            <p className="mt-1 pl-6 text-emerald-800">They were asked for a review again.</p>
          ) : f.followupQueued ? (
            <p className="mt-1 pl-6 text-emerald-800">The review request is on its way.</p>
          ) : f.followupNote ? (
            <p className="mt-1 pl-6 text-amber-800">No review request was sent. {f.followupNote}</p>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-start gap-2">
        {owner && !resolvedAt ? (
          <>
            <QuickAction action={resolveAction} fields={{ escalationId: f.id, notify: "1" }} label="Resolve and ask for a review" icon="checkcircle" tone="primary" />
            <QuickAction action={resolveAction} fields={{ escalationId: f.id, notify: "0" }} label="Resolve only" icon="check" />
          </>
        ) : null}
        {owner && resolvedAt && !followupGone && !f.followupQueued ? <QuickAction action={resolveAction} fields={{ escalationId: f.id, notify: "1" }} label="Ask for a review" icon="send" /> : null}
        <a href={whatsApp} target="_blank" rel="noopener noreferrer" className={`${ghostClass} !px-3 !py-1.5`}>
          <Icon name="message" className="h-4 w-4 text-emerald-600" />
          Reply on WhatsApp
        </a>
      </div>
    </div>
  );
}
