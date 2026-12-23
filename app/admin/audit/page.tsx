import { Card, Cell, PageTitle, Pagination, pageParam, Table, when } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { adminAudit, PAGE_SIZE } from "@/lib/dashboard/queries";

export default async function Audit({ searchParams }: { searchParams: Promise<{ page?: string; tenant?: string }> }) {
  const admin = await requireAdmin();
  const { page: rawPage, tenant } = await searchParams;
  const page = pageParam(rawPage);
  const data = await adminAudit(admin.db, page, tenant);
  const href = (p: number) => `/admin/audit?${new URLSearchParams({ ...(tenant ? { tenant } : {}), page: String(p) })}`;
  return (
    <>
      <PageTitle>Audit log</PageTitle>
      <p className="-mt-2 mb-3 text-sm text-gray-600">Who changed what. Secrets are never written here. The log can be added to but not edited or deleted.</p>
      <Card>
        <Table head={["When", "Business", "Who", "Action", "What", "Details"]} empty="Nothing logged yet.">
          {data.rows.map((a) => (
            <tr key={a.id}>
              <Cell>{when(a.at)}</Cell>
              <Cell>{a.tenant}</Cell>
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
