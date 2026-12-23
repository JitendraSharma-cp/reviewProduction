import Link from "next/link";
import { StatusFilter } from "@/components/Filters";
import { Badge, buttonClass, Card, Cell, ghostClass, inputClass, PageTitle, Pagination, pageParam, statusTone, Table, when } from "@/components/ui";
import { requireTenantUser } from "@/lib/auth/session";
import { listRequests, PAGE_SIZE } from "@/lib/dashboard/queries";

const STATUSES = ["scheduled", "sent", "link_opened", "escalated", "held", "failed", "cancelled"];

export default async function Requests({ searchParams }: { searchParams: Promise<{ page?: string; status?: string; q?: string }> }) {
  const user = await requireTenantUser();
  const { page: rawPage, status, q } = await searchParams;
  const page = pageParam(rawPage);
  const data = await listRequests(user.db, user.tenantId, { page, status, q });
  const query = (extra: Record<string, string>) => new URLSearchParams({ ...(status ? { status } : {}), ...(q ? { q } : {}), ...extra }).toString();
  return (
    <>
      <PageTitle aside={user.role === "owner" ? <Link href={`/app/requests/export?${query({})}`} className={ghostClass}>Download CSV</Link> : null}>Customers</PageTitle>
      <form className="mb-3 flex gap-2">
        {status ? <input type="hidden" name="status" value={status} /> : null}
        <input name="q" defaultValue={q ?? ""} placeholder="Search name, number or service" className={`${inputClass} mt-0 max-w-sm`} maxLength={60} />
        <button type="submit" className={buttonClass}>
          Search
        </button>
      </form>
      <StatusFilter base="/app/requests" params={{ status, q }} options={STATUSES} />
      <Card>
        <Table head={["Added", "Customer", "WhatsApp", "Service", "Status", "Message", "Opened"]} empty="No customers match.">
          {data.rows.map((r) => (
            <tr key={r.id}>
              <Cell>{when(r.createdAt)}</Cell>
              <Cell>{r.name}</Cell>
              <Cell>{r.phone}</Cell>
              <Cell>{r.service}</Cell>
              <Cell>
                <Badge tone={statusTone(r.status)}>{r.status.replace("_", " ")}</Badge>
              </Cell>
              <Cell>{r.sendStatus ? <Badge tone={statusTone(r.sendStatus)}>{r.sendStatus}</Badge> : null}</Cell>
              <Cell>{r.opens || ""}</Cell>
            </tr>
          ))}
        </Table>
        <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} href={(p) => `/app/requests?${query({ page: String(p) })}`} />
      </Card>
    </>
  );
}
