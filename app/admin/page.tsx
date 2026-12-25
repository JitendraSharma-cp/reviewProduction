import Link from "next/link";
import { Badge, Card, Cell, Notice, PageTitle, Stat, StatGrid, statusTone, Table, when } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { adminHealth, adminProblemJobs, adminTenants } from "@/lib/dashboard/queries";

export default async function AdminHome() {
  const admin = await requireAdmin();
  const [health, tenants, problems] = await Promise.all([adminHealth(admin.db), adminTenants(admin.db), adminProblemJobs(admin.db)]);
  return (
    <>
      <PageTitle description="Health of the platform and a summary of every business.">Overview</PageTitle>
      {health.tickStale ? (
        <Notice tone="red">
          The job tick has not run {health.lastTick ? `since ${when(health.lastTick)}` : "yet"}. Delayed messages are waiting. Check the cron-job.org job that calls /api/jobs/tick.
        </Notice>
      ) : (
        <Notice tone="green">The job tick last ran {when(health.lastTick)}.</Notice>
      )}
      <StatGrid columns={4}>
        <Stat label="Overdue jobs" value={health.dueJobs} icon="clock" tone={health.dueJobs ? "amber" : "slate"} />
        <Stat label="Failed jobs" value={health.deadJobs} icon="xcircle" tone={health.deadJobs ? "red" : "slate"} />
        <Stat label="Unknown send outcomes" value={health.unknownSends} icon="alert" tone={health.unknownSends ? "amber" : "slate"} />
        <Stat label="Held requests" value={health.heldRequests} icon="pause" />
      </StatGrid>
      <Card title="Businesses" aside={<Link href="/admin/tenants" className="font-medium text-brand-700 hover:underline">Manage</Link>}>
        <Table head={["Business", "Status", "Sending", "Requests", "Held", "Failed", "Private feedback"]} empty="No businesses yet.">
          {tenants.map((t) => (
            <tr key={t.id}>
              <Cell>
                <Link href={`/admin/tenants/${t.id}`} className="font-semibold text-slate-900 hover:text-brand-700 hover:underline">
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
                <Link href={`/admin/tenants/${j.tenantId}/jobs`} className="font-medium text-brand-700 hover:underline">
                  {j.tenant}
                </Link>
              </Cell>
              <Cell>{j.type}</Cell>
              <Cell>
                <Badge tone={statusTone(j.status)}>{j.status}</Badge>
              </Cell>
              <Cell>{j.attempts}</Cell>
              <Cell>{when(j.runAt)}</Cell>
              <Cell className="max-w-xs truncate md:max-w-xs">{j.error}</Cell>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
