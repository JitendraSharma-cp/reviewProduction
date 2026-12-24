import { Badge, Card, Cell, Pagination, pageParam, statusTone, Table, when } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { adminFeedback, PAGE_SIZE } from "@/lib/dashboard/queries";

export default async function Feedback({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ page?: string }> }) {
  const admin = await requireAdmin();
  const { id } = await params;
  const { page: rawPage } = await searchParams;
  const page = pageParam(rawPage);
  const data = await adminFeedback(admin.db, page, id);
  const href = (p: number) => `/admin/tenants/${id}/feedback?page=${p}`;
  return (
    <Card>
      <Table head={["When", "Customer", "Topics", "Urgency", "Summary", "Owner alert"]} empty="No private feedback yet.">
        {data.rows.map((f) => (
          <tr key={f.id}>
            <Cell>{when(f.createdAt)}</Cell>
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
  );
}
