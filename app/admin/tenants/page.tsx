import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { Field, IconInput } from "@/components/forms";
import { Badge, Card, Cell, PageTitle, statusTone, Table, when } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { adminTenants } from "@/lib/dashboard/queries";
import { createTenantAction } from "../actions";

export default async function Tenants() {
  const admin = await requireAdmin();
  const tenants = await adminTenants(admin.db);
  return (
    <>
      <PageTitle description="Each business is kept apart. Open one to manage its settings, people and activity.">Businesses</PageTitle>
      <Card title="Add a business" description="You get its webhook address and secret once, right after you create it.">
        <ActionForm action={createTenantAction} submit="Create business" className="max-w-md space-y-4">
          <Field label="Business name">
            <IconInput icon="building" name="name" required minLength={2} maxLength={80} autoComplete="off" placeholder="Glow Salon, Pune" />
          </Field>
        </ActionForm>
      </Card>
      <Card>
        <Table head={["Business", "Status", "Sending", "Requests", "Created"]} empty="No businesses yet.">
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
              <Cell>{when(t.createdAt)}</Cell>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
