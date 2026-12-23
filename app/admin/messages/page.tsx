import { StatusFilter } from "@/components/Filters";
import { Badge, Card, Cell, PageTitle, Pagination, pageParam, statusTone, Table, when } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { adminMessages, PAGE_SIZE } from "@/lib/dashboard/queries";

const STATUSES = ["queued", "sent", "delivered", "read", "failed", "unknown"];

export default async function Messages({ searchParams }: { searchParams: Promise<{ page?: string; tenant?: string; status?: string }> }) {
  const admin = await requireAdmin();
  const { page: rawPage, tenant, status } = await searchParams;
  const page = pageParam(rawPage);
  const data = await adminMessages(admin.db, page, tenant, status);
  const href = (p: number) => `/admin/messages?${new URLSearchParams({ ...(tenant ? { tenant } : {}), ...(status ? { status } : {}), page: String(p) })}`;
  return (
    <>
      <PageTitle>Messages</PageTitle>
      <p className="-mt-2 mb-3 text-sm text-gray-600">Every WhatsApp send. &quot;Unknown&quot; means the request may or may not have reached WhatsApp: it is never sent again automatically.</p>
      <StatusFilter base="/admin/messages" params={{ tenant, status }} options={STATUSES} />
      <Card>
        <Table head={["When", "Business", "To", "Template", "Category", "Status", "Error"]} empty="No messages.">
          {data.rows.map((m) => (
            <tr key={m.id}>
              <Cell>{when(m.at)}</Cell>
              <Cell>{m.tenant}</Cell>
              <Cell>{m.phone}</Cell>
              <Cell>{m.template}</Cell>
              <Cell>{m.category}</Cell>
              <Cell>
                <Badge tone={statusTone(m.status)}>{m.status}</Badge>
              </Cell>
              <Cell className="max-w-xs truncate">{m.error}</Cell>
            </tr>
          ))}
        </Table>
        <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} href={href} />
      </Card>
    </>
  );
}
