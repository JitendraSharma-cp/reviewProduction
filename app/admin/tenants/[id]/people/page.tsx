import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { ActionForm } from "@/components/ActionForm";
import { Field, IconInput } from "@/components/forms";
import { Badge, Card, Cell, inputClass, Notice, Table } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { memberships, tenants, users } from "@/lib/db/schema";
import { withTenant } from "@/lib/db/tenant";
import { deleteUserAction, inviteAction, memberActiveAction, resetLinkAction } from "../../../actions";

export default async function People({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  const { id } = await params;
  const [tenant] = await admin.db.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, id));
  if (!tenant) notFound();
  // The admin connection can read every business, so the query names this one.
  const members = await withTenant(admin.db, id, (tx) =>
    tx
      .select({ userId: memberships.userId, role: memberships.role, active: memberships.active, email: users.email, name: users.name })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.tenantId, id))
  );
  const hidden = <input type="hidden" name="tenantId" value={id} />;

  return (
    <Card>
      <Table head={["Person", "Access", ""]} empty="Nobody has joined yet. Invite the owner below.">
        {members.map((m) => (
          <tr key={m.userId}>
            <Cell>
              <span className="block min-w-0 text-left">
                <span className="block font-medium text-slate-900">{m.name}</span>
                <span className="block break-all text-xs text-slate-500">{m.email}</span>
              </span>
            </Cell>
            <Cell>
              <span className="inline-flex flex-wrap items-center gap-2">
                <span className="capitalize">{m.role}</span>
                <Badge tone={m.active ? "green" : "amber"}>{m.active ? "active" : "disabled"}</Badge>
              </span>
            </Cell>
            <Cell>
              <div className="flex flex-wrap items-start justify-end gap-2">
                <ActionForm action={resetLinkAction} submit="Reset password" quiet>
                  {hidden}
                  <input type="hidden" name="userId" value={m.userId} />
                </ActionForm>
                <ActionForm action={memberActiveAction} submit={m.active ? "Disable" : "Enable"} quiet>
                  {hidden}
                  <input type="hidden" name="userId" value={m.userId} />
                  <input type="hidden" name="active" value={m.active ? "0" : "1"} />
                </ActionForm>
                <ActionForm action={deleteUserAction} submit="Delete" danger confirm={`Delete ${m.email}? Their account is removed for good and they can no longer sign in.`}>
                  {hidden}
                  <input type="hidden" name="userId" value={m.userId} />
                </ActionForm>
              </div>
            </Cell>
          </tr>
        ))}
      </Table>
      <div className="mt-4 border-t border-gray-100 pt-4">
        <Notice tone="blue">An invite link works once and expires in 3 days. Send it to the person yourself (email or WhatsApp).</Notice>
        <ActionForm action={inviteAction} submit="Make an invite link" className="mt-4 space-y-4">
          {hidden}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_16rem]">
            <Field label="Email">
              <IconInput icon="user" name="email" type="email" required autoComplete="off" placeholder="owner@business.com" />
            </Field>
            <Field label="Role">
              <select name="role" className={inputClass}>
                <option value="owner">Owner (changes settings)</option>
                <option value="staff">Staff (adds customers, views)</option>
              </select>
            </Field>
          </div>
        </ActionForm>
      </div>
    </Card>
  );
}
