import { notFound } from "next/navigation";
import { and, eq, ne } from "drizzle-orm";
import { ActionForm } from "@/components/ActionForm";
import { AiFields, aiLine } from "@/components/AiFields";
import { CountrySelect } from "@/components/CountrySelect";
import { DelayInput } from "@/components/DelayInput";
import { Field, RadioSegments, Switch } from "@/components/forms";
import { ProfileFields } from "@/components/ProfileFields";
import { Badge, Collapsible, inputClass, when } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { loadAiStatus } from "@/lib/ai/config";
import { loadProfile } from "@/lib/dashboard/context";
import { businessTypeLabel } from "@/lib/form";
import { tenantSettings, tenantSources, tenantWhatsapp, tenants } from "@/lib/db/schema";
import { withTenant } from "@/lib/db/tenant";
import { DEFAULT_DELAY_SECONDS } from "@/lib/settings";
import { deleteTenantAction, previewPayloadAction, renameTenantAction, rotateSecretAction, saveAiAction, testAiAction, saveDefaultsAction, saveProfileAction, saveSettingsAction, saveSourceAction, saveWhatsappAction, setSendingAction, setStatusAction } from "../../actions";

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
    const sources = await tx.select().from(tenantSources).where(and(eq(tenantSources.tenantId, id), ne(tenantSources.type, "qr_form"))).orderBy(tenantSources.createdAt);
    return { settings, whatsapp, sources };
  });
  const { settings, whatsapp, sources } = detail;
  const [ai, profile] = await Promise.all([loadAiStatus(admin.db, id), loadProfile(admin.db, id)]);
  const aiSummary = !ai.enabled ? <Badge>off</Badge> : ai.hasOwnKey ? <Badge tone="green">own service</Badge> : ai.platform.configured ? <Badge tone="green">platform service</Badge> : <Badge tone="amber">none: plain summaries</Badge>;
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

      <Collapsible title="Business profile" summary={`${businessTypeLabel(profile.businessType)}, ${profile.services.length} service${profile.services.length === 1 ? "" : "s"}`}>
        <p className="mb-3 text-sm text-gray-600">The services fill the list when a customer is added by hand. The kind of business shapes the private form&apos;s one-tap messages.</p>
        <ActionForm action={saveProfileAction} submit="Save profile" after="keep" className="space-y-5">
          {hidden}
          <ProfileFields initialType={profile.businessType} initialServices={profile.services} />
        </ActionForm>
      </Collapsible>

      <Collapsible title="Review settings" defaultOpen={!settings?.googlePlaceId} summary={settings?.googlePlaceId ? "Place ID set" : <Badge tone="amber">Place ID missing</Badge>}>
        <ActionForm action={saveSettingsAction} submit="Save settings" after="keep" className="space-y-5">
          {hidden}
          <Field label="Google Place ID (or paste the review link)" hint="The review button opens this business's Google review form.">
            <input name="placeId" defaultValue={settings?.googlePlaceId ?? ""} className={inputClass} placeholder="ChIJ..." autoComplete="off" spellCheck={false} />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Country" hint="Assumed for a number with no country code.">
              <CountrySelect value={settings?.defaultCountry} label="Country" />
            </Field>
            <Field label="Owner alert WhatsApp number" hint="Told about private feedback.">
              <input name="ownerPhone" defaultValue={settings?.ownerAlertPhone ?? ""} className={inputClass} inputMode="tel" placeholder="98111 22233 or +44 7700 900123" />
            </Field>
          </div>
          <DelayInput seconds={settings?.sendDelaySeconds ?? DEFAULT_DELAY_SECONDS} label="Wait before sending (up to 7 days)" />
        </ActionForm>
      </Collapsible>

      <Collapsible title="Missing details" summary={`stand-in name "${settings?.defaultCustomerName ?? "there"}"`}>
        <p className="mb-3 text-sm text-gray-600">
          Many systems only send a number. The stand-in name and service label are used for anything the sender leaves out. A name that arrives later replaces the stand-in.
        </p>
        <ActionForm action={saveDefaultsAction} submit="Save" after="keep" className="space-y-5">
          {hidden}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Name to use when none is given" hint='The message reads "Hi there" with the usual choice.'>
              <input name="customerName" defaultValue={settings?.defaultCustomerName ?? "there"} maxLength={40} className={inputClass} />
            </Field>
            <Field label="Service to use when none is given" hint="Blank uses the business name.">
              <input name="serviceLabel" defaultValue={settings?.defaultServiceLabel ?? ""} maxLength={80} className={inputClass} />
            </Field>
          </div>
        </ActionForm>
      </Collapsible>

      <Collapsible title="AI summaries" summary={aiSummary}>
        <p className="mb-3 text-sm text-gray-600">
          {aiLine(ai)} A business can use any of the listed AI services with its own key. Without its own, it uses the one set on the <a className="underline" href="/admin/ai">AI page</a>. The saved key is hidden; leave the box blank to keep it.
        </p>
        <ActionForm action={saveAiAction} submit="Save AI settings" after="keep">
          {hidden}
          <AiFields provider={ai.provider} model={ai.model} fallbackModel={ai.fallbackModel} hasKey={ai.hasOwnKey} showEnabled enabled={ai.enabled} removeLabel="Remove the business's own key (use the platform's service)" keyLabel="API key" />
        </ActionForm>
        <div className="mt-4 border-t border-gray-100 pt-4">
          <p className="mb-2 text-xs text-gray-500">Sends one made-up note through whatever this business would use now, to check the key and model.</p>
          <ActionForm action={testAiAction} submit="Test it">
            {hidden}
          </ActionForm>
        </div>
      </Collapsible>

      <Collapsible title="WhatsApp sender" defaultOpen={whatsapp?.senderMode !== "own"} summary={whatsapp?.senderMode === "own" ? <Badge tone="green">on</Badge> : <Badge tone="amber">not set up</Badge>}>
        <p className="mb-3 text-sm text-gray-600">
          Saved token: {whatsapp?.accessTokenEnc ? <Badge tone="green">stored (hidden)</Badge> : <Badge>none</Badge>}. Leave the token blank to keep it. Template category last seen: {whatsapp?.templateCategory ?? "not seen yet"}.
        </p>
        <ActionForm action={saveWhatsappAction} submit="Save sender" after="keep" className="space-y-5">
          {hidden}
          <RadioSegments
            name="mode"
            legend="Send from this business's own WhatsApp number"
            options={[
              { id: "own", label: "On" },
              { id: "disabled", label: "Off" },
            ]}
            defaultValue={whatsapp?.senderMode === "own" ? "own" : "disabled"}
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Phone number ID">
              <input name="phoneNumberId" defaultValue={whatsapp?.phoneNumberId ?? ""} className={inputClass} inputMode="numeric" autoComplete="off" />
            </Field>
            <Field label="Access token" hint="Leave blank to keep the saved one.">
              <input name="token" type="password" autoComplete="new-password" className={inputClass} placeholder={whatsapp?.accessTokenEnc ? "\u2022".repeat(24) : "Paste the token"} />
            </Field>
          </div>
          <fieldset className="space-y-4 rounded-2xl border border-slate-200 p-4">
            <legend className="px-1 text-sm font-semibold text-slate-900">Message templates approved by Meta</legend>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Review request" hint="Name and service. Two link buttons.">
                <input name="clientTemplate" defaultValue={whatsapp?.clientTemplate ?? ""} className={inputClass} placeholder="review_buttons" />
              </Field>
              <Field label="Owner alert" hint="Customer, service, urgency, summary, suggested reply.">
                <input name="alertTemplate" defaultValue={whatsapp?.alertTemplate ?? ""} className={inputClass} placeholder="owner_feedback_alert" />
              </Field>
              <Field label="Automatic apology (optional)" hint="Name, business, apology.">
                <input name="replyTemplate" defaultValue={whatsapp?.replyTemplate ?? ""} className={inputClass} placeholder="feedback_apology" />
              </Field>
              <Field label="Resolved, please review (optional)" hint="Name, business. One link button.">
                <input name="resolvedTemplate" defaultValue={whatsapp?.resolvedTemplate ?? ""} className={inputClass} placeholder="issue_resolved_review" />
              </Field>
            </div>
          </fieldset>
        </ActionForm>
      </Collapsible>

      <Collapsible title="Sources" summary={`${sources.length} source${sources.length === 1 ? "" : "s"}`}>
        <p className="mb-3 text-sm text-gray-600">A source that is switched off is locked for the business: its owner sees the matching page with a lock and is told to ask their provider to enable it. Google Sheet starts switched off for every business: switch it on below to give it to this one.</p>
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
            ) : null}
            <ActionForm action={saveSourceAction} submit="Save source" after="keep" className="space-y-4">
              {hidden}
              <input type="hidden" name="sourceId" value={s.id} />
              <Switch name="enabled" label="Enabled for this business" hint="Off locks the matching page for its owner." defaultChecked={s.enabled} />
              {/* Closed boxes are still sent with the form, so saving keeps the mapping and rule. */}
              <details className="rounded-xl border border-slate-200 px-3 py-2.5">
                <summary className="cursor-pointer text-sm font-medium text-slate-700">Advanced: field mapping and trigger rule</summary>
                <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="Field mapping (JSON)" hint="externalId, name, phone, service, event, timestamp">
                    <textarea name="fieldMapping" rows={3} defaultValue={JSON.stringify(s.fieldMapping ?? {}, null, 1)} className={`${inputClass} font-mono text-xs`} spellCheck={false} />
                  </Field>
                  <Field label="Trigger rule (JSON)" hint={'For example {"acceptAll": true} or {"anyOf": ["invoice.paid"]}'}>
                    <textarea name="triggerRule" rows={3} defaultValue={JSON.stringify(s.triggerRule ?? {})} className={`${inputClass} font-mono text-xs`} spellCheck={false} />
                  </Field>
                </div>
              </details>
            </ActionForm>
            {s.type === "webhook" || s.type === "sheet" ? (
              <div className="mt-3 border-t border-gray-100 pt-3">
                <p className="mb-2 text-sm font-medium">Try a sample payload</p>
                <p className="mb-2 text-xs text-gray-600">Paste one event as the other system sends it. It shows what is read from it and whether it would start a request. Nothing is saved or sent. It uses the saved mapping and rule (under Advanced).</p>
                <ActionForm action={previewPayloadAction} submit="Check this sample" after="keep">
                  {hidden}
                  <input type="hidden" name="sourceId" value={s.id} />
                  <textarea name="sample" rows={5} className={`${inputClass} font-mono text-xs`} placeholder={'{"phone": "919876543210", "status": "paid"}'} />
                </ActionForm>
              </div>
            ) : null}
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
        <ActionForm action={renameTenantAction} submit="Save name" after="keep" className="max-w-md space-y-4">
          {hidden}
          <Field label="Name">
            <input name="name" defaultValue={tenant.name} required minLength={2} maxLength={80} autoComplete="off" className={inputClass} />
          </Field>
        </ActionForm>
      </Collapsible>

      <Collapsible title="Delete this business" danger>
        <p className="mb-3 text-sm text-gray-600">
          This removes the business with all its customers, requests, messages, feedback, sources and settings, and every person who belongs only to it. It cannot be undone. If you only want to stop it for now, use Pause business instead.
        </p>
        <ActionForm action={deleteTenantAction} submit="Delete this business for good" danger className="max-w-md space-y-4">
          {hidden}
          <Field
            label={
              <>
                Type the business name to confirm: <strong>{tenant.name}</strong>
              </>
            }
          >
            <input name="typedName" required autoComplete="off" className={inputClass} />
          </Field>
        </ActionForm>
      </Collapsible>
      <p className="text-xs text-gray-500">Created {when(tenant.createdAt)}.</p>
    </>
  );
}
