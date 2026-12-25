import { ActionForm } from "@/components/ActionForm";
import { Field, IconInput } from "@/components/forms";
import { Badge, Card, Cell, Notice, PageTitle, Table } from "@/components/ui";
import { listPeople } from "@/lib/admin/tenants";
import { requireAdmin } from "@/lib/auth/session";
import { deleteUserAction, inviteSuperAdminAction } from "../actions";

export default async function AdminsPage() {
  const admin = await requireAdmin();
  const people = await listPeople(admin.db);
  const admins = people.filter((p) => p.role === "super_admin");

  return (
    <>
      <PageTitle description={<>People who can manage every business. A business&apos;s own owners and staff are on that business&apos;s People tab.</>}>Super admins</PageTitle>

      <Card>
        <Table head={["Name", "Email", "Status", ""]} empty="No super admins.">
          {admins.map((p) => (
            <tr key={p.userId}>
              <Cell>{p.name}</Cell>
              <Cell>{p.email}</Cell>
              <Cell>
                <Badge tone={p.active ? "green" : "amber"}>{p.active ? "active" : "disabled"}</Badge>
              </Cell>
              <Cell>
                {p.userId === admin.userId ? (
                  <span className="text-xs text-gray-500">You</span>
                ) : (
                  <ActionForm action={deleteUserAction} submit="Delete" danger confirm={`Delete the super admin ${p.email}? Their account is removed for good.`}>
                    <input type="hidden" name="userId" value={p.userId} />
                  </ActionForm>
                )}
              </Cell>
            </tr>
          ))}
        </Table>
        <div className="mt-4 border-t border-gray-100 pt-4">
          <Notice tone="blue">An invite link works once and expires in 3 days. Send it to the person yourself. They set their own password and must turn on two-step verification.</Notice>
          <ActionForm action={inviteSuperAdminAction} submit="Make a super admin invite link" className="mt-4 max-w-md space-y-4">
            <Field label="Email">
              <IconInput icon="shield" name="email" type="email" required autoComplete="off" placeholder="name@company.com" />
            </Field>
          </ActionForm>
        </div>
      </Card>

    </>
  );
}
