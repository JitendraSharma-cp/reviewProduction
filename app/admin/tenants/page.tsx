import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { Badge, Card, Cell, inputClass, PageTitle, statusTone, Table, when } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { adminTenants } from "@/lib/dashboard/queries";
import { createTenantAction } from "../actions";

export default async function Tenants() {
  const admin = await requireAdmin();
  const tenants = await adminTenants(admin.db);
  return (
    <>
      <PageTitle>Businesses</PageTitle>
      <Card title="Add a business">
        <ActionForm action={createTenantAction} submit="Create">
          <label className="block text-sm font-medium">
            Business name
            <input name="name" required minLength={2} maxLength={80} className={inputClass} />
          </label>
        </ActionForm>
      </Card>
      <Card>
        <Table head={["Business", "Status", "Sending", "Requests", "Created"]} empty="No businesses yet.">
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
              <Cell>{when(t.createdAt)}</Cell>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
