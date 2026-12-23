import { ActionForm } from "@/components/ActionForm";
import { StatusFilter } from "@/components/Filters";
import { Badge, Card, Cell, PageTitle, Pagination, pageParam, statusTone, Table, when } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { adminEvents, PAGE_SIZE } from "@/lib/dashboard/queries";
import { replayAction } from "../actions";

const STATUSES = ["received", "processed", "failed", "duplicate", "held", "ignored"];

export default async function Events({ searchParams }: { searchParams: Promise<{ page?: string; tenant?: string; status?: string }> }) {
  const admin = await requireAdmin();
  const { page: rawPage, tenant, status } = await searchParams;
  const page = pageParam(rawPage);
  const data = await adminEvents(admin.db, page, tenant, status);
  const params = { tenant, status };
  const href = (p: number) => `/admin/events?${new URLSearchParams({ ...(tenant ? { tenant } : {}), ...(status ? { status } : {}), page: String(p) })}`;
  return (
    <>
      <PageTitle>Events</PageTitle>
      <p className="-mt-2 mb-3 text-sm text-gray-600">Every call from a webhook, sheet, import or form, stored as received. Replay reprocesses one with the source&apos;s current mapping.</p>
      <StatusFilter base="/admin/events" params={params} options={STATUSES} />
      <Card>
        <Table head={["Received", "Business", "Source", "Event ID", "Status", "Error", ""]} empty="No events.">
          {data.rows.map((e) => (
            <tr key={e.id}>
              <Cell>{when(e.receivedAt)}</Cell>
              <Cell>{e.tenant}</Cell>
              <Cell>{e.source}</Cell>
              <Cell className="max-w-[10rem] truncate">{e.externalId}</Cell>
              <Cell>
                <Badge tone={statusTone(e.status)}>{e.status}</Badge>
              </Cell>
              <Cell className="max-w-xs truncate">{e.error}</Cell>
              <Cell>
                {["failed", "received", "held", "ignored"].includes(e.status) ? (
                  <ActionForm action={replayAction} submit="Replay">
                    <input type="hidden" name="tenantId" value={e.tenantId} />
                    <input type="hidden" name="eventId" value={e.id} />
                  </ActionForm>
                ) : null}
              </Cell>
            </tr>
          ))}
        </Table>
        <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} href={href} />
      </Card>
    </>
  );
}
