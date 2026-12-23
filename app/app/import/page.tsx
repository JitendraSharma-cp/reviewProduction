import { PageTitle } from "@/components/ui";
import { requireTenantUser } from "@/lib/auth/session";
import { ImportWizard } from "./ImportWizard";

export default async function ImportPage() {
  await requireTenantUser({ owner: true });
  return (
    <>
      <PageTitle>Import a file</PageTitle>
      <p className="-mt-2 mb-4 text-sm text-gray-600">Upload an Excel (.xlsx) or CSV file of customers who agreed to get WhatsApp messages. You will see a preview and can fix the columns before anything is saved.</p>
      <ImportWizard />
    </>
  );
}
