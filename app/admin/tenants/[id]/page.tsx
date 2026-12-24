import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { ActionForm } from "@/components/ActionForm";
import { Badge, Collapsible, inputClass, when } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { tenantSettings, tenantSources, tenantWhatsapp, tenants } from "@/lib/db/schema";
import { withTenant } from "@/lib/db/tenant";
import { ADMIN_MAX_DELAY_MINUTES } from "@/lib/settings";
import { deleteTenantAction, renameTenantAction, rotateSecretAction, saveSettingsAction, saveSourceAction, saveWhatsappAction, setSendingAction, setStatusAction } from "../../actions";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async function TenantPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  const [tenant] = await admin.db.select().from(tenants).where(eq(tenants.id, id));
  if (!tenant) notFound();
  const detail = await withTenant(admin.db, id, async (tx) => {
    // The admin connection can read every business, so each query names this one. Do not rely on the tenant setting alone.
    const [settings] = await tx.select().from(tenantSettings).where(eq(tenantSettings.tenantId, id));
    const [whatsapp] = await tx.select().from(tenantWhatsapp).where(eq(tenantWhatsapp.tenantId, id));
    const sources = await tx.select().from(tenantSources).where(eq(tenantSources.tenantId, id)).orderBy(tenantSources.createdAt);
    return { settings, whatsapp, sources };
  });
  const { settings, whatsapp, sources } = detail;
  const base = (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
  const hidden = <input type="hidden" name="tenantId" value={id} />;

  return (
    <>
      <Collapsible title="Sending" defaultOpen summary={<Badge tone={settings?.sendingEnabled ? "green" : "amber"}>{settings?.sendingEnabled ? "on" : "off"}</Badge>}>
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
      </Collapsible>

      <Collapsible title="Review settings" defaultOpen={!settings?.googlePlaceId} summary={settings?.googlePlaceId ? "Place ID set" : <Badge tone="amber">Place ID missing</Badge>}>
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
        </ActionForm>
      </Collapsible>

      <Collapsible title="WhatsApp sender" defaultOpen={whatsapp?.senderMode !== "own"} summary={whatsapp?.senderMode === "own" ? <Badge tone="green">on</Badge> : <Badge tone="amber">not set up</Badge>}>
        <p className="mb-3 text-sm text-gray-600">
          Saved token: {whatsapp?.accessTokenEnc ? <Badge tone="green">stored (hidden)</Badge> : <Badge>none</Badge>}. Leave the token blank to keep it. Template category last seen: {whatsapp?.templateCategory ?? "not seen yet"}.
        </p>
        <ActionForm action={saveWhatsappAction} submit="Save sender">
          {hidden}
          <label className="block text-sm font-medium">
            Mode
            <select name="mode" defaultValue={whatsapp?.senderMode === "own" ? "own" : "disabled"} className={inputClass}>
              <option value="own">On: send from this business&apos;s own WhatsApp number</option>
              <option value="disabled">Off</option>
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
            Phone number ID
            <input name="phoneNumberId" defaultValue={whatsapp?.phoneNumberId ?? ""} className={inputClass} inputMode="numeric" autoComplete="off" />
          </label>
          <label className="block text-sm font-medium">
            Access token (blank keeps the saved one)
            <input name="token" type="password" autoComplete="new-password" className={inputClass} />
          </label>
        </ActionForm>
      </Collapsible>

      <Collapsible title="Sources" summary={`${sources.length} source${sources.length === 1 ? "" : "s"}`}>
        <p className="mb-3 text-sm text-gray-600">A source that is switched off is locked for the business: its owner sees the matching page with a lock and is told to ask their provider to enable it.</p>
        {sources.map((s) => (
          <details key={s.id} className="group mb-3 rounded-lg border border-gray-200 p-3">
            <summary className="mb-0 flex cursor-pointer list-none flex-wrap items-center gap-2 [&::-webkit-details-marker]:hidden">
              <span aria-hidden className="text-xs text-gray-400 transition-transform group-open:rotate-90">
                &#9654;
              </span>
              <strong className="text-sm">{s.name}</strong>
              <Badge>{s.type}</Badge>
              <Badge tone={s.enabled ? "green" : "amber"}>{s.enabled ? "enabled" : "disabled"}</Badge>
            </summary>
            <div className="mt-3" />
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
          </details>
        ))}
      </Collapsible>

      <Collapsible title="Business name" summary={tenant.name}>
        <ActionForm action={renameTenantAction} submit="Save name">
          {hidden}
          <label className="block text-sm font-medium">
            Name
            <input name="name" defaultValue={tenant.name} required minLength={2} maxLength={80} autoComplete="off" className={inputClass} />
          </label>
        </ActionForm>
      </Collapsible>

      <Collapsible title="Delete this business" danger>
        <p className="mb-3 text-sm text-gray-600">
          This removes the business with all its customers, requests, messages, feedback, sources and settings, and every person who belongs only to it. It cannot be undone. If you only want to stop it for now, use Pause business instead.
        </p>
        <ActionForm action={deleteTenantAction} submit="Delete this business for good" danger>
          {hidden}
          <label className="block text-sm font-medium">
            Type the business name to confirm: <strong>{tenant.name}</strong>
            <input name="typedName" required autoComplete="off" className={inputClass} />
          </label>
        </ActionForm>
      </Collapsible>
      <p className="text-xs text-gray-500">Created {when(tenant.createdAt)}.</p>
    </>
  );
}
