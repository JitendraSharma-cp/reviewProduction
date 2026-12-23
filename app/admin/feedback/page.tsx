import { Badge, Card, Cell, PageTitle, Pagination, pageParam, statusTone, Table, when } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { adminFeedback, PAGE_SIZE } from "@/lib/dashboard/queries";

export default async function Feedback({ searchParams }: { searchParams: Promise<{ page?: string; tenant?: string }> }) {
  const admin = await requireAdmin();
  const { page: rawPage, tenant } = await searchParams;
  const page = pageParam(rawPage);
  const data = await adminFeedback(admin.db, page, tenant);
  const href = (p: number) => `/admin/feedback?${new URLSearchParams({ ...(tenant ? { tenant } : {}), page: String(p) })}`;
  return (
    <>
      <PageTitle>Private feedback</PageTitle>
      <Card>
        <Table head={["When", "Business", "Customer", "Topics", "Urgency", "Summary", "Owner alert"]} empty="No private feedback yet.">
          {data.rows.map((f) => (
            <tr key={f.id}>
              <Cell>{when(f.createdAt)}</Cell>
              <Cell>{f.tenant}</Cell>
              <Cell>
                {f.name}
                <br />
                <span className="text-xs text-gray-500">{f.phone}</span>
              </Cell>
              <Cell>{f.chips.join(", ")}</Cell>
              <Cell>{f.urgency ? <Badge tone={f.urgency === "high" ? "red" : f.urgency === "medium" ? "amber" : "gray"}>{f.urgency}</Badge> : null}</Cell>
              <Cell className="max-w-sm">{f.summary ?? "Waiting for the summary"}</Cell>
              <Cell>{f.alertStatus ? <Badge tone={statusTone(f.alertStatus)}>{f.alertStatus.replace("_", " ")}</Badge> : <Badge>pending</Badge>}</Cell>
            </tr>
          ))}
        </Table>
        <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} href={href} />
      </Card>
    </>
  );
}
