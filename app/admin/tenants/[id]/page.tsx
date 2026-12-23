import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { ActionForm } from "@/components/ActionForm";
import { Badge, Card, Cell, inputClass, Notice, PageTitle, statusTone, Table, when } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { memberships, tenantSettings, tenantSources, tenantWhatsapp, tenants, users } from "@/lib/db/schema";
import { withTenant } from "@/lib/db/tenant";
import { ADMIN_MAX_DELAY_MINUTES } from "@/lib/settings";
import { inviteAction, memberActiveAction, resetLinkAction, rotateSecretAction, saveSettingsAction, saveSourceAction, saveWhatsappAction, setSendingAction, setStatusAction } from "../../actions";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async function TenantPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  const [tenant] = await admin.db.select().from(tenants).where(eq(tenants.id, id));
  if (!tenant) notFound();
  const detail = await withTenant(admin.db, id, async (tx) => {
    const [settings] = await tx.select().from(tenantSettings);
    const [whatsapp] = await tx.select().from(tenantWhatsapp);
    const sources = await tx.select().from(tenantSources).orderBy(tenantSources.createdAt);
    const members = await tx.select({ userId: memberships.userId, role: memberships.role, active: memberships.active, email: users.email, name: users.name }).from(memberships).innerJoin(users, eq(users.id, memberships.userId));
    return { settings, whatsapp, sources, members };
  });
  const { settings, whatsapp, sources, members } = detail;
  const base = (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
  const hidden = <input type="hidden" name="tenantId" value={id} />;

  return (
    <>
      <PageTitle aside={<Badge tone={statusTone(tenant.status)}>{tenant.status}</Badge>}>{tenant.name}</PageTitle>
      <p className="-mt-2 mb-4 text-sm">
        <Link href={`/admin/events?tenant=${id}`} className="underline">Events</Link> · <Link href={`/admin/messages?tenant=${id}`} className="underline">Messages</Link> ·{" "}
        <Link href={`/admin/feedback?tenant=${id}`} className="underline">Private feedback</Link> · <Link href={`/admin/audit?tenant=${id}`} className="underline">Audit log</Link>
      </p>

      <Card title="Sending">
        <p className="mb-3 text-sm text-gray-600">
          Sending is <strong>{settings?.sendingEnabled ? "on" : "off"}</strong>. While it is off, every new request is saved and held. Turning it on releases the held ones, each after the usual delay.
        </p>
        <div className="flex flex-wrap gap-3">
          <ActionForm action={setSendingAction} submit={settings?.sendingEnabled ? "Turn sending off" : "Turn sending on"} danger={Boolean(settings?.sendingEnabled)}>
            {hidden}
            <input type="hidden" name="on" value={settings?.sendingEnabled ? "0" : "1"} />
          </ActionForm>
          <ActionForm action={setStatusAction} submit={tenant.status === "active" ? "Pause business" : "Resume business"} danger={tenant.status === "active"} confirm={tenant.status === "active" ? "Pause this business? Its people cannot sign in and customer links stop working." : undefined}>
            {hidden}
            <input type="hidden" name="status" value={tenant.status === "active" ? "paused" : "active"} />
          </ActionForm>
        </div>
      </Card>

      <Card title="Review settings">
        <ActionForm action={saveSettingsAction} submit="Save settings">
          {hidden}
          <label className="block text-sm font-medium">
            Google Place ID (or paste the review link)
            <input name="placeId" defaultValue={settings?.googlePlaceId ?? ""} className={inputClass} placeholder="ChIJ..." />
          </label>
          <label className="block text-sm font-medium">
            Owner alert WhatsApp number (with country code)
            <input name="ownerPhone" defaultValue={settings?.ownerAlertPhone ?? ""} className={inputClass} placeholder="919811122233" />
          </label>
          <label className="block text-sm font-medium">
            Delay before sending (minutes, 0 to {ADMIN_MAX_DELAY_MINUTES})
            <input name="delayMinutes" type="number" min={0} max={ADMIN_MAX_DELAY_MINUTES} defaultValue={settings?.sendDelayMinutes ?? 120} className={inputClass} />
          </label>
          <label className="block text-sm font-medium">
            Language
            <select name="language" defaultValue={settings?.language ?? "en"} className={inputClass}>
              <option value="en">English</option>
              <option value="hi">Hindi</option>
              <option value="gu">Gujarati</option>
            </select>
          </label>
        </ActionForm>
      </Card>

      <Card title="WhatsApp sender">
        <p className="mb-3 text-sm text-gray-600">
          Saved token: {whatsapp?.accessTokenEnc ? <Badge tone="green">stored (hidden)</Badge> : <Badge>none</Badge>}. Leave the token blank to keep it. Template category last seen: {whatsapp?.templateCategory ?? "not seen yet"}.
        </p>
        <ActionForm action={saveWhatsappAction} submit="Save sender">
          {hidden}
          <label className="block text-sm font-medium">
            Mode
            <select name="mode" defaultValue={whatsapp?.senderMode ?? "disabled"} className={inputClass}>
              <option value="shared">Shared: CreatPix&apos;s number</option>
              <option value="own">Own: the business&apos;s number</option>
              <option value="disabled">Disabled</option>
            </select>
          </label>
          <label className="block text-sm font-medium">
            Review message template
            <input name="clientTemplate" defaultValue={whatsapp?.clientTemplate ?? ""} className={inputClass} placeholder="review_buttons" />
          </label>
          <label className="block text-sm font-medium">
            Owner alert template
            <input name="alertTemplate" defaultValue={whatsapp?.alertTemplate ?? ""} className={inputClass} placeholder="owner_feedback_alert" />
          </label>
          <label className="block text-sm font-medium">
            Phone number ID (own number only)
            <input name="phoneNumberId" defaultValue={whatsapp?.phoneNumberId ?? ""} className={inputClass} inputMode="numeric" />
          </label>
          <label className="block text-sm font-medium">
            Access token (own number only; blank keeps the saved one)
            <input name="token" type="password" autoComplete="off" className={inputClass} />
          </label>
        </ActionForm>
      </Card>

      <Card title="Sources">
        {sources.map((s) => (
          <div key={s.id} className="mb-4 rounded-lg border border-gray-200 p-3">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <strong className="text-sm">{s.name}</strong>
              <Badge>{s.type}</Badge>
              <Badge tone={s.enabled ? "green" : "amber"}>{s.enabled ? "enabled" : "disabled"}</Badge>
            </div>
            {s.type === "webhook" || s.type === "sheet" ? (
              <p className="mb-2 break-all text-xs text-gray-600">
                URL: <code>{`${base}/api/w/${s.publicKey}`}</code>
              </p>
            ) : s.type === "qr_form" ? (
              <p className="mb-2 break-all text-xs text-gray-600">
                Form: <code>{`${base}/f/${s.publicKey}`}</code>
              </p>
            ) : null}
            <ActionForm action={saveSourceAction} submit="Save source">
              {hidden}
              <input type="hidden" name="sourceId" value={s.id} />
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="enabled" defaultChecked={s.enabled} /> Enabled
              </label>
              <label className="block text-sm font-medium">
                Default country (two letters)
                <input name="defaultCountry" defaultValue={s.defaultCountry} maxLength={2} className={inputClass} />
              </label>
              <label className="block text-sm font-medium">
                Field mapping (JSON: externalId, name, phone, service, event, timestamp)
                <textarea name="fieldMapping" rows={3} defaultValue={JSON.stringify(s.fieldMapping ?? {}, null, 1)} className={`${inputClass} font-mono text-xs`} />
              </label>
              <label className="block text-sm font-medium">
                Trigger rule (JSON: {`{"acceptAll": true}`} or {`{"anyOf": ["invoice.paid"]}`})
                <textarea name="triggerRule" rows={2} defaultValue={JSON.stringify(s.triggerRule ?? {})} className={`${inputClass} font-mono text-xs`} />
              </label>
            </ActionForm>
            {s.type === "webhook" || s.type === "sheet" ? (
              <div className="mt-3 border-t border-gray-100 pt-3">
                <ActionForm action={rotateSecretAction} submit="Make a new secret" danger confirm="Make a new secret? The old one stops working immediately and whoever sends events must be updated.">
                  {hidden}
                  <input type="hidden" name="sourceId" value={s.id} />
                </ActionForm>
              </div>
            ) : null}
          </div>
        ))}
      </Card>

      <Card title="People">
        <Table head={["Name", "Email", "Role", "Status", ""]} empty="Nobody has joined yet. Invite the owner below.">
          {members.map((m) => (
            <tr key={m.userId}>
              <Cell>{m.name}</Cell>
              <Cell>{m.email}</Cell>
              <Cell>{m.role}</Cell>
              <Cell>
                <Badge tone={m.active ? "green" : "amber"}>{m.active ? "active" : "disabled"}</Badge>
              </Cell>
              <Cell>
                <div className="flex flex-wrap gap-2">
                  <ActionForm action={memberActiveAction} submit={m.active ? "Disable" : "Enable"} danger={m.active}>
                    {hidden}
                    <input type="hidden" name="userId" value={m.userId} />
                    <input type="hidden" name="active" value={m.active ? "0" : "1"} />
                  </ActionForm>
                  <ActionForm action={resetLinkAction} submit="Reset password link">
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
          <ActionForm action={inviteAction} submit="Make an invite link">
            {hidden}
            <label className="block text-sm font-medium">
              Email
              <input name="email" type="email" required className={inputClass} />
            </label>
            <label className="block text-sm font-medium">
              Role
              <select name="role" className={inputClass}>
                <option value="owner">Owner (changes settings)</option>
                <option value="staff">Staff (adds customers, views)</option>
              </select>
            </label>
          </ActionForm>
        </div>
      </Card>
      <p className="text-xs text-gray-500">Created {when(tenant.createdAt)}.</p>
    </>
  );
}
