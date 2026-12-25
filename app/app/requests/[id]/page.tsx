import { customerLabel } from "@/components/CustomerName";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { FeedbackPanel } from "@/components/FeedbackPanel";
import { Icon, type IconName } from "@/components/Icons";
import { LocalTime } from "@/components/LocalTime";
import { QuickAction } from "@/components/QuickAction";
import { Avatar, Badge, Card, EmptyState, ghostClass, RequestPill, statusTone } from "@/components/ui";
import { requireTenantUser } from "@/lib/auth/session";
import { requestDetail, type MessageLine } from "@/lib/dashboard/queries";
import { isoTime } from "@/lib/dates";
import { requestStatus } from "@/lib/status";
import { markPaidAction } from "../../actions";

const MESSAGES: Record<MessageLine["kind"], string> = {
  request: "Review request on WhatsApp",
  alert: "Alert to you on WhatsApp",
  reply: "Apology to the customer",
  followup: "Asked for a review again",
};
const TONES = { slate: "bg-slate-100 text-slate-600", blue: "bg-sky-100 text-sky-700", green: "bg-emerald-100 text-emerald-700", amber: "bg-amber-100 text-amber-800", red: "bg-rose-100 text-rose-700" };

interface Step {
  at: string;
  icon: IconName;
  tone: keyof typeof TONES;
  title: string;
  detail?: ReactNode;
  /** Has not happened yet. */
  ahead?: boolean;
}

/** One customer: what happened to them and when, and anything they wrote. */
export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireTenantUser();
  const { id } = await params;
  const r = await requestDetail(user.db, user.tenantId, id);
  if (!r) notFound();

  const steps: Step[] = [];
  const add = (at: Date | null, step: Omit<Step, "at">) => {
    const iso = isoTime(at);
    if (iso) steps.push({ at: iso, ...step });
  };
  add(r.createdAt, { icon: "userplus", tone: "slate", title: "Added to your customers" });
  add(r.paidAt, { icon: "checkcircle", tone: "green", title: "Marked as paid" });
  for (const m of r.messages) {
    add(m.at, {
      icon: "send",
      tone: m.status === "failed" ? "red" : m.status === "unknown" ? "amber" : "blue",
      title: MESSAGES[m.kind],
      detail: (
        <span className="mt-1 flex flex-wrap items-center gap-2">
          <Badge tone={statusTone(m.status)}>{m.status}</Badge>
          {m.error ? <span className="text-xs text-rose-700">{m.error}</span> : null}
        </span>
      ),
    });
  }
  for (const open of r.opened) add(open.at, { icon: "eye", tone: "green", title: open.kind === "review" ? "Opened your Google review page" : "Opened the private feedback form" });
  if (r.feedback) {
    add(r.feedback.createdAt, { icon: "inbox", tone: "red", title: "Wrote to you privately" });
    add(r.feedback.resolvedAt, { icon: "shieldcheck", tone: "green", title: "Marked resolved" });
  }
  steps.sort((a, b) => a.at.localeCompare(b.at));
  if (r.status === "scheduled") add(r.runAt, { icon: "clock", tone: "blue", title: "The review request goes out", ahead: true });

  const unpaid = r.status === "pending" || r.status === "ready";
  return (
    <>
      <Link href="/app/requests" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-brand-700">
        <Icon name="chevright" className="h-4 w-4 rotate-180" />
        All customers
      </Link>

      <Card>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <Avatar name={r.name} className="h-14 w-14 text-lg" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight text-slate-900">{customerLabel(r.name)}</h1>
              <RequestPill status={r.status} />
            </div>
            <p className="mt-0.5 text-sm text-slate-500">
              +{r.phone}
              {r.service ? ` · ${r.service}` : ""}
            </p>
            <p className="mt-1 text-sm text-slate-600">{requestStatus(r.status).help}</p>
          </div>
          <div className="flex shrink-0 flex-wrap items-start gap-2">
            {unpaid ? <QuickAction action={markPaidAction} fields={{ requestId: r.id }} label="Mark paid" icon="checkcircle" tone="primary" /> : null}
            <a href={`https://wa.me/${r.phone}`} target="_blank" rel="noopener noreferrer" className={`${ghostClass} !px-3 !py-1.5`}>
              <Icon name="message" className="h-4 w-4 text-emerald-600" />
              WhatsApp
            </a>
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-1 items-start gap-x-6 lg:grid-cols-2">
        <Card title="Timeline" description="Exact dates and times, in your time zone.">
          <ol>
            {steps.map((step, index) => (
              <li key={`${step.at}-${index}`} className="relative flex gap-4 pb-6 last:pb-0">
                {index < steps.length - 1 ? <span aria-hidden="true" className="absolute bottom-0 left-[15px] top-8 w-px bg-slate-200" /> : null}
                <span className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${step.ahead ? "border border-dashed border-sky-400 bg-white text-sky-700" : TONES[step.tone]}`}>
                  <Icon name={step.icon} className="h-4 w-4" />
                </span>
                <div className="min-w-0 pt-1">
                  <p className="text-sm font-medium text-slate-900">{step.title}</p>
                  <p className="text-xs text-slate-500">
                    {step.ahead ? "Planned for " : ""}
                    <LocalTime value={step.at} />
                  </p>
                  {step.detail}
                </div>
              </li>
            ))}
          </ol>
        </Card>

        <Card title="Private message">
          {r.feedback ? (
            <FeedbackPanel feedback={r.feedback} owner={user.role === "owner"} />
          ) : (
            <EmptyState icon="inbox" title="Nothing written">
              If they open your private link and write to you, it shows here.
            </EmptyState>
          )}
        </Card>
      </div>
    </>
  );
}
