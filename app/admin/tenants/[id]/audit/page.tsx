import { Card, Cell, Pagination, pageParam, Table, when } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { adminAudit, PAGE_SIZE } from "@/lib/dashboard/queries";

export default async function Audit({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ page?: string }> }) {
  const admin = await requireAdmin();
  const { id } = await params;
  const { page: rawPage } = await searchParams;
  const page = pageParam(rawPage);
  const data = await adminAudit(admin.db, page, id);
  const href = (p: number) => `/admin/tenants/${id}/audit?page=${p}`;
  return (
    <>
      <p className="mb-3 text-sm text-gray-600">Who changed what in this business. Secrets are never written here. The log can be added to but not edited or deleted.</p>
      <Card>
        <Table head={["When", "Who", "Action", "What", "Details"]} empty="Nothing logged yet.">
          {data.rows.map((a) => (
            <tr key={a.id}>
              <Cell>{when(a.at)}</Cell>
              <Cell className="max-w-[12rem] truncate">{a.actor}</Cell>
              <Cell>{a.action}</Cell>
              <Cell>{a.entity}</Cell>
              <Cell className="max-w-sm truncate font-mono text-xs">{a.after ? JSON.stringify(a.after) : ""}</Cell>
            </tr>
          ))}
        </Table>
        <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} href={href} />
      </Card>
    </>
  );
}
