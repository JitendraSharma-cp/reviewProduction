import { Badge, Card, Cell, statusTone, Table, when } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { adminHealth, adminTenantJobs } from "@/lib/dashboard/queries";

export default async function Jobs({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  const { id } = await params;
  const [jobs, health] = await Promise.all([adminTenantJobs(admin.db, id), adminHealth(admin.db)]);
  return (
    <>
      <p className="mb-3 text-sm text-gray-600">
        The latest 50 jobs of this business (delayed sends and the like). The platform&apos;s job tick last ran {when(health.lastTick) || "never"}.
      </p>
      <Card>
        <Table head={["Due", "Type", "Status", "Tries", "Error"]} empty="No jobs yet.">
          {jobs.map((j) => (
            <tr key={j.id}>
              <Cell>{when(j.runAt)}</Cell>
              <Cell>{j.type}</Cell>
              <Cell>
                <Badge tone={statusTone(j.status)}>{j.status}</Badge>
              </Cell>
              <Cell>{j.attempts}</Cell>
              <Cell className="max-w-md">{j.error}</Cell>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
