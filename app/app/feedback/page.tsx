import { Badge, Card, PageTitle, Pagination, pageParam, statusTone, when } from "@/components/ui";
import { requireTenantUser } from "@/lib/auth/session";
import { listFeedback, PAGE_SIZE } from "@/lib/dashboard/queries";

export default async function Feedback({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const user = await requireTenantUser();
  const page = pageParam((await searchParams).page);
  const data = await listFeedback(user.db, user.tenantId, page);
  return (
    <>
      <PageTitle>Private feedback</PageTitle>
      <p className="-mt-2 mb-4 text-sm text-gray-600">Customers who chose &quot;Tell us privately&quot; instead of writing a public review. Only your team sees this.</p>
      {data.rows.length === 0 ? <Card>No private feedback yet.</Card> : null}
      {data.rows.map((f) => (
        <Card key={f.id}>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <strong>{f.name}</strong>
            <span className="text-sm text-gray-500">{f.phone}</span>
            {f.service ? <span className="text-sm text-gray-500">· {f.service}</span> : null}
            <span className="text-sm text-gray-500">· {when(f.createdAt)}</span>
            {f.urgency ? <Badge tone={f.urgency === "high" ? "red" : f.urgency === "medium" ? "amber" : "gray"}>{f.urgency} urgency</Badge> : null}
            {f.alertStatus ? <Badge tone={statusTone(f.alertStatus)}>alert {f.alertStatus.replace("_", " ")}</Badge> : null}
          </div>
          <p className="text-sm">
            <span className="text-gray-500">Topics:</span> {f.chips.join(", ") || "none chosen"}
          </p>
          {f.note ? <p className="mt-1 whitespace-pre-wrap text-sm">&ldquo;{f.note}&rdquo;</p> : null}
          <div className="mt-3 rounded-lg bg-gray-50 p-3 text-sm">
            <p className="text-xs uppercase tracking-wide text-gray-500">Summary {f.aiSource && f.aiSource !== "rule-based" ? "(AI)" : f.aiSource ? "(automatic)" : ""}</p>
            <p>{f.summary ?? "The summary is being written."}</p>
            {f.reply ? (
              <>
                <p className="mt-2 text-xs uppercase tracking-wide text-gray-500">Suggested first reply</p>
                <p className="whitespace-pre-wrap">{f.reply}</p>
                <a href={`https://wa.me/${f.phone}?text=${encodeURIComponent(f.reply)}`} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-sm underline">
                  Open in WhatsApp
                </a>
              </>
            ) : null}
          </div>
        </Card>
      ))}
      <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} href={(p) => `/app/feedback?page=${p}`} />
    </>
  );
}
