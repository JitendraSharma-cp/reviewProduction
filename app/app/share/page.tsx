import QRCode from "qrcode";
import { Card, Notice, PageTitle } from "@/components/ui";
import { requireTenantUser } from "@/lib/auth/session";
import { baseUrl, formKey } from "@/lib/dashboard/context";
import { PrintButton } from "./PrintButton";

export default async function Share() {
  const user = await requireTenantUser({ owner: true });
  const key = await formKey(user.db, user.tenantId);
  if (!key) {
    return (
      <>
        <PageTitle>QR and link</PageTitle>
        <Notice tone="amber">The sign-up form is not available for your business yet. Ask your CreatPix contact.</Notice>
      </>
    );
  }
  const link = `${baseUrl()}/f/${key}`;
  // A QR code of our own address, made on the server: nothing about it is sent anywhere.
  const svg = await QRCode.toString(link, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
  return (
    <>
      <PageTitle>QR and link</PageTitle>
      <p className="-mt-2 mb-4 text-sm text-gray-600">Put this on the counter or the bill. A customer scans it, types their name and WhatsApp number, agrees to be messaged, and gets one message about their visit.</p>
      <Card title="Print">
        <div className="mx-auto max-w-xs text-center">
          <p className="mb-2 font-medium">{user.tenantName}</p>
          <div className="mx-auto w-56" dangerouslySetInnerHTML={{ __html: svg }} />
          <p className="mt-2 text-sm">Scan to share your feedback</p>
        </div>
        <div className="mt-4 text-center print:hidden">
          <PrintButton />
        </div>
      </Card>
      <Card title="Link">
        <code className="block break-all rounded bg-gray-50 p-3 text-sm">{link}</code>
        <p className="mt-2 text-xs text-gray-500">The form asks for consent and limits how often one number or one person can submit.</p>
      </Card>
    </>
  );
}
