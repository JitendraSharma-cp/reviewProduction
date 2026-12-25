import { customerLabel } from "@/components/CustomerName";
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
      <Table head={["When", "Customer", "Urgency", "What they wrote", "Reply sent", "Owner alert", "Resolved"]} empty="No private feedback yet.">
        {data.rows.map((f) => (
          <tr key={f.id}>
            <Cell>{when(f.createdAt)}</Cell>
            <Cell>
              {customerLabel(f.name)}
              <br />
              <span className="text-xs text-gray-500">{f.phone}</span>
            </Cell>
            <Cell>{f.urgency ? <Badge tone={f.urgency === "high" ? "red" : f.urgency === "medium" ? "amber" : "gray"}>{f.urgency}</Badge> : null}</Cell>
            <Cell className="max-w-xs">
              {f.note ? <span className="block whitespace-pre-wrap break-words">{f.note}</span> : null}
              <span className="mt-1 block text-xs text-gray-500">{f.summary ?? "Waiting for the summary"}</span>
            </Cell>
            <Cell className="max-w-xs text-xs">{f.replyText ?? <span className="text-gray-500">{f.replyNote ?? "Nothing yet"}</span>}</Cell>
            <Cell>{f.alertStatus ? <Badge tone={statusTone(f.alertStatus)}>{f.alertStatus.replace("_", " ")}</Badge> : <Badge>pending</Badge>}</Cell>
            <Cell className="text-xs">
              {f.resolvedAt ? when(f.resolvedAt) : <Badge tone="amber">open</Badge>}
              {f.followupNote ? <span className="mt-1 block text-amber-800">{f.followupNote}</span> : null}
            </Cell>
          </tr>
        ))}
      </Table>
      <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} href={href} />
    </Card>
  );
}
