import { Badge, Card, Cell, PageTitle, statusTone, Table, when } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { adminHealth, adminProblemJobs } from "@/lib/dashboard/queries";

export default async function Jobs() {
  const admin = await requireAdmin();
  const [jobs, health] = await Promise.all([adminProblemJobs(admin.db), adminHealth(admin.db)]);
  return (
    <>
      <PageTitle>Jobs</PageTitle>
      <p className="-mt-2 mb-3 text-sm text-gray-600">
        Failed jobs, and jobs more than 5 minutes overdue. Last tick: {when(health.lastTick) || "never"}. Sends with an unknown outcome ({health.unknownSends}) are listed under Messages.
      </p>
      <Card>
        <Table head={["Due", "Business", "Type", "Status", "Tries", "Error"]} empty="Nothing needs attention.">
          {jobs.map((j) => (
            <tr key={j.id}>
              <Cell>{when(j.runAt)}</Cell>
              <Cell>{j.tenant}</Cell>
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
