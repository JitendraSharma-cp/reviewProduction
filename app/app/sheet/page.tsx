import { ActionForm } from "@/components/ActionForm";
import { Card, Locked, Notice, PageTitle } from "@/components/ui";
import { requireTenantUser } from "@/lib/auth/session";
import { baseUrl, featureAccess } from "@/lib/dashboard/context";
import { sheetSource, webhookUrl } from "@/lib/dashboard/sheet";
import { connectSheetAction } from "../actions";

export default async function Sheet() {
  const user = await requireTenantUser({ owner: true });
  if (!(await featureAccess(user.db, user.tenantId)).sheet) {
    return (
      <>
        <PageTitle description={<>Keep your customers in a Google Sheet? A small script sends a row here when its Status becomes Paid, Done, Delivered, Completed or Received. It never changes your sheet except two columns of its own.</>}>Google Sheet</PageTitle>
        <Locked what="The Google Sheet connection" />
      </>
    );
  }
  const source = await sheetSource(user.db, user.tenantId);
  return (
    <>
      <PageTitle description={<>Keep your customers in a Google Sheet? A small script sends a row here when its Status becomes Paid, Done, Delivered, Completed or Received. It never changes your sheet except two columns of its own.</>}>Google Sheet</PageTitle>
      <Card title="1. Connect">
        {source ? (
          <>
            <p className="mb-3 text-sm">
              Address: <code className="break-all">{webhookUrl(baseUrl(), source.publicKey)}</code>
            </p>
            {source.hasSecret ? (
              <>
                <Notice tone="blue">The secret is not stored anywhere we can show it. If you lost it, make a new one. The old one stops working at once, so update the script right after.</Notice>
                <ActionForm action={connectSheetAction} submit="Make a new secret" danger confirm="Make a new secret? The old one stops working immediately.">
                  <input type="hidden" name="rotate" value="1" />
                </ActionForm>
              </>
            ) : (
              <ActionForm action={connectSheetAction} submit="Make my secret">
                <p className="text-sm text-gray-600">This makes the secret your sheet script needs. It is shown once, so copy it straight away.</p>
              </ActionForm>
            )}
          </>
        ) : (
          <Locked what="The Google Sheet connection" />
        )}
      </Card>
      <Card title="2. Set up the sheet (about 5 minutes)">
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          <li>
            Row 1 needs these headers: <code>Client Name</code>, <code>WhatsApp Number</code>, and optionally <code>Service</code>. If there is no <code>Status</code> column, step 4 adds one with a dropdown. The script fills <code>Request ID</code> and <code>Feedback Status</code> itself.
          </li>
          <li>
            In the sheet open <strong>Extensions → Apps Script</strong>, paste the script your CreatPix contact gives you (<code>connectors/google-sheet/Code.gs</code>), and save.
          </li>
          <li>
            In <strong>Project Settings → Script Properties</strong> add <code>WEBHOOK_URL</code> and <code>WEBHOOK_SECRET</code> with the two values from step 1.
          </li>
          <li>Reload the sheet and use the new <strong>Feedback → Set up (run once)</strong> menu, then approve the permissions.</li>
          <li>Test with your own number: add a row and set its Status to Paid. The Feedback Status column shows what happened.</li>
        </ol>
        <p className="mt-3 text-xs text-gray-500">Anyone who can edit the script can read the secret, so do not share edit access widely.</p>
      </Card>
    </>
  );
}
