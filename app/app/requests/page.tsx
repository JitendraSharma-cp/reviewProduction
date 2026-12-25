import Link from "next/link";
import { CustomerName } from "@/components/CustomerName";
import { StatusFilter } from "@/components/Filters";
import { Icon } from "@/components/Icons";
import { LocalTime } from "@/components/LocalTime";
import { QuickAction } from "@/components/QuickAction";
import { buttonClass, Card, Cell, ghostClass, PageTitle, Pagination, pageParam, RequestPill, searchClass, Table } from "@/components/ui";
import { requireTenantUser } from "@/lib/auth/session";
import { featureAccess } from "@/lib/dashboard/context";
import { listRequests, PAGE_SIZE, REQUEST_STATUSES } from "@/lib/dashboard/queries";
import { isoTime } from "@/lib/dates";
import { REQUEST_STATUS } from "@/lib/status";
import { markPaidAction } from "../actions";

const LABELS = Object.fromEntries(Object.entries(REQUEST_STATUS).map(([status, { label }]) => [status, label]));

/** When the customer first opened each button, with the exact date and time. */
function Opened({ google, form }: { google: Date | null; form: Date | null }) {
  const rows = [
    { label: "Google", value: isoTime(google) },
    { label: "Form", value: isoTime(form) },
  ].filter((row): row is { label: string; value: string } => Boolean(row.value));
  if (!rows.length) return <span className="text-slate-300">—</span>;
  return (
    <span className="inline-grid grid-cols-[auto_auto] gap-x-2.5 gap-y-1.5 text-left text-xs">
      {rows.map((row) => (
        <span key={row.label} className="contents">
          <span className="font-semibold text-slate-400">{row.label}</span>
          <LocalTime value={row.value} format="split" className="text-slate-600" />
        </span>
      ))}
    </span>
  );
}

export default async function Requests({ searchParams }: { searchParams: Promise<{ page?: string; status?: string; q?: string }> }) {
  const user = await requireTenantUser();
  const { page: rawPage, status, q } = await searchParams;
  const page = pageParam(rawPage);
  const [data, access] = await Promise.all([listRequests(user.db, user.tenantId, { page, status, q }), featureAccess(user.db, user.tenantId)]);
  const query = (extra: Record<string, string>) => new URLSearchParams({ ...(status ? { status } : {}), ...(q ? { q } : {}), ...extra }).toString();
  return (
    <>
      <PageTitle
        description="Everyone you have added, where each request stands, and when they opened your links."
        aside={
          <>
            {user.role === "owner" ? (
              <Link href={`/app/requests/export?${query({})}`} className={ghostClass} prefetch={false}>
                <Icon name="download" className="h-4 w-4" />
                Download CSV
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
        Customers
      </PageTitle>
      <form className="mb-4 flex gap-2" role="search">
        {status ? <input type="hidden" name="status" value={status} /> : null}
        <div className="relative max-w-md flex-1">
          <Icon name="search" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input name="q" defaultValue={q ?? ""} placeholder="Search name, number or service" aria-label="Search customers" className={`${searchClass} pl-10`} maxLength={60} />
        </div>
        <button type="submit" className={ghostClass}>
          Search
        </button>
      </form>
      <StatusFilter base="/app/requests" params={{ status, q }} options={REQUEST_STATUSES} labels={LABELS} />
      <Card>
        <Table head={["Customer", "Service", "Status", "Opened", "Action"]} empty="No customers match.">
          {data.rows.map((r) => (
            <tr key={r.id}>
              <Cell>
                <CustomerName name={r.name} phone={r.phone} href={`/app/requests/${r.id}`} />
              </Cell>
              <Cell>{r.service}</Cell>
              <Cell>
                <span className="inline-flex flex-col items-start gap-1 text-left">
                  <RequestPill status={r.status} />
                  <span className="whitespace-nowrap text-xs text-slate-400">
                    Added <LocalTime value={isoTime(r.createdAt)!} format="date" />
                  </span>
                </span>
              </Cell>
              <Cell>
                <Opened google={r.googleAt} form={r.privateAt} />
              </Cell>
              <Cell>
                {r.status === "pending" || r.status === "ready" ? (
                  <QuickAction action={markPaidAction} fields={{ requestId: r.id }} label="Mark paid" icon="check" />
                ) : (
                  <Link href={`/app/requests/${r.id}`} className="whitespace-nowrap text-sm font-medium text-brand-700 hover:underline">
                    View
                  </Link>
                )}
              </Cell>
            </tr>
          ))}
        </Table>
        <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} href={(p) => `/app/requests?${query({ page: String(p) })}`} />
      </Card>
    </>
  );
}
