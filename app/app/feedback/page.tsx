import { customerLabel } from "@/components/CustomerName";
import Link from "next/link";
import { FeedbackPanel } from "@/components/FeedbackPanel";
import { LocalTime } from "@/components/LocalTime";
import { Avatar, Badge, Card, EmptyState, PageTitle, Pagination, pageParam, Segments } from "@/components/ui";
import { requireTenantUser } from "@/lib/auth/session";
import { listFeedback, PAGE_SIZE } from "@/lib/dashboard/queries";
import { isoTime } from "@/lib/dates";

const URGENCY = { high: { bar: "border-l-rose-500", tone: "red" }, medium: { bar: "border-l-amber-400", tone: "amber" }, low: { bar: "border-l-slate-300", tone: "gray" } } as const;
const EMPTY = {
  open: { title: "All caught up", body: "When a customer writes to you privately, it waits here until you mark it resolved." },
  resolved: { title: "Nothing resolved yet", body: "Messages you mark resolved are kept here." },
  all: { title: "No private feedback yet", body: "When a customer opens your private link and writes to you, it shows up here with a summary." },
};

export default async function Feedback({ searchParams }: { searchParams: Promise<{ page?: string; state?: string }> }) {
  const user = await requireTenantUser();
  const params = await searchParams;
  const page = pageParam(params.page);
  const state = params.state === "resolved" || params.state === "all" ? params.state : "open";
  const data = await listFeedback(user.db, user.tenantId, page, state === "all" ? undefined : state);
  const href = (to: string) => (to === "open" ? "/app/feedback" : `/app/feedback?state=${to}`);
  return (
    <>
      <PageTitle description="What customers told you privately instead of writing a public review. Only your team sees this.">Private feedback</PageTitle>
      <Segments
        items={[
          { href: href("open"), label: "Open", active: state === "open" },
          { href: href("resolved"), label: "Resolved", active: state === "resolved" },
          { href: href("all"), label: "All", active: state === "all" },
        ]}
      />
      {data.rows.length === 0 ? (
        <Card>
          <EmptyState icon={state === "open" ? "checkcircle" : "inbox"} title={EMPTY[state].title}>
            {EMPTY[state].body}
          </EmptyState>
        </Card>
      ) : null}
      <div className="grid grid-cols-1 items-start gap-x-6 xl:grid-cols-2">
        {data.rows.map((f) => {
          const urgency = f.urgency === "high" || f.urgency === "medium" ? f.urgency : "low";
          return (
            <Card key={f.id} className={`border-l-4 ${f.resolvedAt ? "border-l-emerald-400" : URGENCY[urgency].bar}`}>
              <div className="mb-4 flex items-start gap-3">
                <Avatar name={f.name} />
                <div className="min-w-0 flex-1">
                  <Link href={`/app/requests/${f.requestId}`} className="font-semibold text-slate-900 hover:text-brand-700 hover:underline">
                    {customerLabel(f.name)}
                  </Link>
                  <p className="text-xs text-slate-500">
                    +{f.phone}
                    {f.service ? ` · ${f.service}` : ""} · <LocalTime value={isoTime(f.createdAt) ?? ""} />
                  </p>
                </div>
                {f.resolvedAt ? <Badge tone="green">resolved</Badge> : f.urgency ? <Badge tone={URGENCY[urgency].tone}>{f.urgency} urgency</Badge> : null}
              </div>
              <FeedbackPanel feedback={f} owner={user.role === "owner"} />
            </Card>
          );
        })}
      </div>
      <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} href={(p) => `/app/feedback?${new URLSearchParams({ state, page: String(p) })}`} />
    </>
  );
}
