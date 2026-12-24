import Link from "next/link";
import { Badge, Card, Cell, Notice, PageTitle, statusTone, Table, when } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { adminHealth, adminProblemJobs, adminTenants } from "@/lib/dashboard/queries";

export default async function AdminHome() {
  const admin = await requireAdmin();
  const [health, tenants, problems] = await Promise.all([adminHealth(admin.db), adminTenants(admin.db), adminProblemJobs(admin.db)]);
  return (
    <>
      <PageTitle>Overview</PageTitle>
      {health.tickStale ? (
        <Notice tone="red">
          The job tick has not run {health.lastTick ? `since ${when(health.lastTick)}` : "yet"}. Delayed messages are waiting. Check the cron-job.org job that calls /api/jobs/tick.
        </Notice>
      ) : (
        <Notice tone="green">The job tick last ran {when(health.lastTick)}.</Notice>
      )}
      <div className="mb-6 grid gap-3 sm:grid-cols-4">
        {[
          ["Overdue jobs", health.dueJobs, health.dueJobs ? "amber" : "gray"],
          ["Failed jobs", health.deadJobs, health.deadJobs ? "red" : "gray"],
          ["Sends with unknown outcome", health.unknownSends, health.unknownSends ? "amber" : "gray"],
          ["Held requests", health.heldRequests, "gray"],
        ].map(([label, value, tone]) => (
          <div key={String(label)} className="rounded-xl border border-gray-200 bg-white p-4">
            <p className="text-xs uppercase tracking-wide text-gray-500">{label}</p>
            <p className="mt-1 text-2xl font-semibold">
              {value} {Number(value) ? <Badge tone={tone as "amber"}>check</Badge> : null}
            </p>
          </div>
        ))}
      </div>
      <Card title="Businesses" aside={<Link href="/admin/tenants" className="text-sm underline">Manage</Link>}>
        <Table head={["Business", "Status", "Sending", "Requests", "Held", "Failed", "Private feedback"]} empty="No businesses yet.">
          {tenants.map((t) => (
            <tr key={t.id}>
              <Cell>
                <Link href={`/admin/tenants/${t.id}`} className="font-medium underline">
                  {t.name}
                </Link>
              </Cell>
              <Cell>
                <Badge tone={statusTone(t.status)}>{t.status}</Badge>
              </Cell>
              <Cell>{t.sendingEnabled ? <Badge tone="green">on</Badge> : <Badge tone="amber">off</Badge>}</Cell>
              <Cell>{t.requests}</Cell>
              <Cell>{t.held}</Cell>
              <Cell>{t.failed}</Cell>
              <Cell>{t.escalations}</Cell>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="Jobs that need a look">
        <Table head={["Business", "Type", "Status", "Tries", "Due", "Error"]} empty="No problem jobs.">
          {problems.slice(0, 10).map((j) => (
            <tr key={j.id}>
              <Cell>
                <Link href={`/admin/tenants/${j.tenantId}/jobs`} className="underline">
                  {j.tenant}
                </Link>
              </Cell>
              <Cell>{j.type}</Cell>
              <Cell>
                <Badge tone={statusTone(j.status)}>{j.status}</Badge>
              </Cell>
              <Cell>{j.attempts}</Cell>
              <Cell>{when(j.runAt)}</Cell>
              <Cell className="max-w-xs truncate">{j.error}</Cell>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
