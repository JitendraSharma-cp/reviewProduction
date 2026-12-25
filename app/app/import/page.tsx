import { Locked, PageTitle } from "@/components/ui";
import { requireTenantUser } from "@/lib/auth/session";
import { featureAccess } from "@/lib/dashboard/context";
import { waitingBatches } from "@/lib/dashboard/queries";
import { isoTime } from "@/lib/dates";
import { withTenant } from "@/lib/db/tenant";
import { DEFAULT_GAP_SECONDS, GAP_CHOICES, sendingProblem } from "@/lib/requests";
import { describeDelay } from "@/lib/settings";
import { ImportWizard } from "./ImportWizard";
import { WaitingLists } from "./WaitingLists";

export default async function ImportPage() {
  const user = await requireTenantUser({ owner: true });
  const [access, batches, blocked] = await Promise.all([
    featureAccess(user.db, user.tenantId),
    waitingBatches(user.db, user.tenantId),
    withTenant(user.db, user.tenantId, (tx) => sendingProblem(tx, user.tenantId)),
  ]);
  const lists = batches.map((b) => ({ batchId: b.batchId, label: b.label, ready: b.ready, pending: b.pending, createdAt: isoTime(b.createdAt) ?? "" }));
  return (
    <>
      <PageTitle description="Upload the customer list from your billing software. Check it, save it, then start sending when you are ready.">Import a file</PageTitle>
      {access.csv ? <ImportWizard /> : <div className="mb-6"><Locked what="File import" /></div>}
      <WaitingLists lists={lists} gaps={GAP_CHOICES.map((value) => ({ value, label: describeDelay(value) }))} defaultGap={DEFAULT_GAP_SECONDS} blocked={blocked} />
    </>
  );
}
