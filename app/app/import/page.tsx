import { Locked, PageTitle } from "@/components/ui";
import { requireTenantUser } from "@/lib/auth/session";
import { featureAccess } from "@/lib/dashboard/context";
import { ImportWizard } from "./ImportWizard";

export default async function ImportPage() {
  const user = await requireTenantUser({ owner: true });
  if (!(await featureAccess(user.db, user.tenantId)).csv) {
    return (
      <>
        <PageTitle>Import a file</PageTitle>
        <Locked what="File import" />
      </>
    );
  }
  return (
    <>
      <PageTitle>Import a file</PageTitle>
      <p className="-mt-2 mb-4 text-sm text-gray-600">Upload an Excel (.xlsx) or CSV file of customers who agreed to get WhatsApp messages. You will see a preview and can fix the columns before anything is saved.</p>
      <ImportWizard />
    </>
  );
}
