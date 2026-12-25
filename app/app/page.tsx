import Link from "next/link";
import { CustomerName, customerLabel } from "@/components/CustomerName";
import { Icon, type IconName } from "@/components/Icons";
import { LocalTime } from "@/components/LocalTime";
import { Avatar, Badge, buttonClass, Card, Cell, EmptyState, ghostClass, Meter, PageTitle, RequestPill, Stat, StatGrid, Table } from "@/components/ui";
import { requireTenantUser } from "@/lib/auth/session";
import { featureAccess, loadSetup } from "@/lib/dashboard/context";
import { listFeedback, listRequests, ownerStats } from "@/lib/dashboard/queries";
import { isoTime } from "@/lib/dates";
import { describeDelay } from "@/lib/settings";

export default async function Home() {
  const user = await requireTenantUser();
  const owner = user.role === "owner";
  const [stats, setup, access, open, recent] = await Promise.all([
    ownerStats(user.db, user.tenantId),
    loadSetup(user.db, user.tenantId),
    featureAccess(user.db, user.tenantId),
    listFeedback(user.db, user.tenantId, 1, "open"),
    listRequests(user.db, user.tenantId, { page: 1 }, { limit: 6 }),
  ]);

  const settings = owner ? "/app/settings" : null;
  const steps = [
    { done: setup.placeIdSet, text: "Add your Google Place ID so the review button opens your review page.", href: settings },
    { done: setup.ownerPhoneSet, text: "Add the WhatsApp number that should get private feedback alerts.", href: settings },
    { done: setup.senderReady, text: "WhatsApp is set up for your account.", pending: "WhatsApp is not set up for your account yet. Your CreatPix contact does this.", href: null },
    { done: setup.sendingOn, text: "Review requests are on.", pending: "Sending is off, so new customers are saved and held. Turn it on in Settings when you are ready.", href: settings },
  ];
  const finished = steps.filter((s) => s.done).length;
  const first = user.name.trim().split(/\s+/)[0] || "there";

  const waiting = [
    { count: stats.pending, text: "waiting for payment", icon: "clock" as IconName, href: "/app/requests?status=pending" },
    { count: stats.ready, text: "ready to send", icon: "send" as IconName, href: owner ? "/app/import" : "/app/requests?status=ready" },
    { count: stats.held, text: "on hold", icon: "pause" as IconName, href: "/app/requests?status=held" },
    { count: stats.failed, text: "could not be sent", icon: "alert" as IconName, href: "/app/requests?status=failed" },
  ].filter((w) => w.count > 0);
  const openedShare = stats.sent ? Math.round((stats.opened / stats.sent) * 100) : null;

  return (
    <>
      <PageTitle
        description={`Here is how ${user.tenantName} is doing.`}
        aside={
          <>
            {owner && access.csv ? (
              <Link href="/app/import" className={ghostClass}>
                <Icon name="upload" className="h-4 w-4" />
                Import file
              </Link>
            ) : null}
            {access.quick_add ? (
              <Link href="/app/add" className={buttonClass}>
                <Icon name="userplus" className="h-4 w-4" />
                Add customer
              </Link>
            ) : null}
          </>
        }
      >
        Welcome back, {first}
      </PageTitle>

      {finished < steps.length ? (
        <Card title="Finish setting up" description={`${finished} of ${steps.length} done`}>
          <div className="mb-4 h-2 overflow-hidden rounded-full bg-brand-100" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={finished} aria-label="Setup progress">
            <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${(finished / steps.length) * 100}%` }} />
          </div>
          <ul className="divide-y divide-slate-100">
            {steps.map((step) => {
              const text = step.done ? step.text : (step.pending ?? step.text);
              const row = (
                <span className="flex items-start gap-3 py-3 text-sm">
                  <span className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${step.done ? "bg-emerald-500 text-white" : "border-2 border-slate-300"}`}>
                    {step.done ? <Icon name="check" className="h-3.5 w-3.5" strokeWidth={3} /> : null}
                  </span>
                  <span className={step.done ? "text-slate-500 line-through decoration-slate-300" : "text-slate-800"}>{text}</span>
                  {!step.done && step.href ? <Icon name="chevright" className="ml-auto mt-0.5 h-4 w-4 shrink-0 text-slate-400" /> : null}
                </span>
              );
              return (
                <li key={text}>
                  {!step.done && step.href ? (
                    <Link href={step.href} className="-mx-2 block rounded-lg px-2 transition hover:bg-slate-50">
                      {row}
                    </Link>
                  ) : (
                    row
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      ) : (
        <div className="mb-6 flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
          <Icon name="checkcircle" className="h-5 w-5 shrink-0" />
          You are all set. Review requests go out {describeDelay(setup.delaySeconds)} after a customer pays.
        </div>
      )}

      <StatGrid columns={4}>
        <Stat label="New customers (30 days)" value={stats.last30} icon="users" tone="brand" href="/app/requests" hint={`${stats.last7} in the last 7 days`} />
        <Stat label="Messages sent" value={stats.sent} icon="send" tone="green" hint="All time" />
        <Stat label="Opened Google" value={stats.opened} icon="eye" tone="blue" hint={openedShare === null ? "Tapped your review link" : `${openedShare}% of messages sent`} />
        <Stat label="Needs attention" value={stats.escalated} icon="inbox" tone={stats.escalated ? "red" : "slate"} href="/app/feedback" hint={stats.escalated ? "Unhappy customers waiting" : "Nobody is waiting"} />
      </StatGrid>

      {waiting.length ? (
        <div className="-mt-2 mb-6 flex flex-wrap gap-2">
          {waiting.map((w) => (
            <Link key={w.text} href={w.href} className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-sm text-slate-700 shadow-sm transition hover:border-brand-200 hover:text-brand-700">
              <Icon name={w.icon} className="h-4 w-4 text-slate-400" />
              <strong className="font-semibold text-slate-900">{w.count}</strong> {w.text}
              <Icon name="chevright" className="h-3.5 w-3.5 text-slate-400" />
            </Link>
          ))}
        </div>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-x-6 lg:grid-cols-5">
        <Card title="From customer to review" description="All time" className="lg:col-span-3">
          <Meter label="Customers added" value={stats.total} max={stats.total} hint="" />
          <Meter label="Message sent" value={stats.sent} max={stats.total} />
          <Meter label="Opened Google" value={stats.opened} max={stats.total} />
          <Meter label="Opened private form" value={stats.openedPrivate} max={stats.total} />
          <Meter label="Wrote to you" value={stats.feedback} max={stats.total} />
          <p className="mt-3 text-xs leading-5 text-slate-500">Google does not tell us whether someone who opened your review page went on to write a review.</p>
        </Card>

        <Card title="Needs your attention" className="lg:col-span-2" aside={open.total ? <Link href="/app/feedback" className="font-medium text-brand-700 hover:underline">See all</Link> : null}>
          {open.rows.length === 0 ? (
            <EmptyState icon="checkcircle" title="All caught up">
              Private messages you have not resolved show up here.
            </EmptyState>
          ) : (
            <ul className="-mx-2 space-y-1">
              {open.rows.slice(0, 4).map((f) => (
                <li key={f.id}>
                  <Link href={`/app/requests/${f.requestId}`} className="flex gap-3 rounded-xl p-2 transition hover:bg-slate-50">
                    <Avatar name={f.name} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-slate-900">{customerLabel(f.name)}</span>
                        {f.urgency ? <Badge tone={f.urgency === "high" ? "red" : f.urgency === "medium" ? "amber" : "gray"}>{f.urgency}</Badge> : null}
                      </span>
                      <span className="mt-0.5 line-clamp-2 text-sm text-slate-500">{f.summary ?? f.note}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Recent customers" aside={recent.total ? <Link href="/app/requests" className="font-medium text-brand-700 hover:underline">All {recent.total}</Link> : null}>
        <Table head={["Customer", "Service", "Status", "Added"]} empty="No customers yet. Add one, or import a file.">
          {recent.rows.map((r) => (
            <tr key={r.id}>
              <Cell>
                <CustomerName name={r.name} phone={r.phone} href={`/app/requests/${r.id}`} />
              </Cell>
              <Cell>{r.service}</Cell>
              <Cell>
                <RequestPill status={r.status} />
              </Cell>
              <Cell className="whitespace-nowrap text-slate-500">
                <LocalTime value={isoTime(r.createdAt) ?? ""} />
              </Cell>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
