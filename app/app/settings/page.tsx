import { ActionForm } from "@/components/ActionForm";
import { CountrySelect } from "@/components/CountrySelect";
import { DelayInput } from "@/components/DelayInput";
import { Field } from "@/components/forms";
import { ProfileFields } from "@/components/ProfileFields";
import { Badge, inputClass, Notice, SettingsSection } from "@/components/ui";
import { requireTenantUser } from "@/lib/auth/session";
import { loadProfile, loadSetup } from "@/lib/dashboard/context";
import { saveOwnDefaultsAction, saveOwnProfileAction, saveOwnSettingsAction, setOwnSendingAction } from "../actions";

export default async function Settings() {
  const user = await requireTenantUser({ owner: true });
  const [setup, profile] = await Promise.all([loadSetup(user.db, user.tenantId), loadProfile(user.db, user.tenantId)]);
  return (
    <>
      <SettingsSection title="Sending" description="Whether review requests go out at all.">
        <p className="mb-2 flex items-center gap-2 text-sm font-medium text-slate-900">
          Review requests are <Badge tone={setup.sendingOn ? "green" : "amber"}>{setup.sendingOn ? "on" : "off"}</Badge>
        </p>
        <p className="mb-4 text-sm text-slate-600">
          {setup.sendingOn ? "Turning them off holds new customers until you turn them on again." : "While they are off, new customers are saved and held. Turning them on sends the held ones after your usual wait."}
        </p>
        {!setup.senderReady ? <Notice tone="amber">WhatsApp is not set up for your account yet, so held requests stay held. Your CreatPix contact does this.</Notice> : null}
        <ActionForm action={setOwnSendingAction} submit={setup.sendingOn ? "Turn sending off" : "Turn sending on"} danger={setup.sendingOn}>
          <input type="hidden" name="on" value={setup.sendingOn ? "0" : "1"} />
        </ActionForm>
      </SettingsSection>

      <SettingsSection title="Your business" description="The services fill the list when you add a customer, and the kind of business shapes your private form.">
        <ActionForm action={saveOwnProfileAction} submit="Save" after="keep" className="space-y-5">
          <ProfileFields initialType={profile.businessType} initialServices={profile.services} />
        </ActionForm>
      </SettingsSection>

      <SettingsSection title="Review link and alerts" description="Where customers leave their review, where you are alerted, and when the message goes out.">
        <ActionForm action={saveOwnSettingsAction} submit="Save" after="keep" className="space-y-5">
          <Field label="Google Place ID (or paste your Google review link)" hint="The review button opens this business's Google review form.">
            <input name="placeId" defaultValue={setup.placeId ?? ""} className={inputClass} placeholder="ChIJ..." autoComplete="off" spellCheck={false} />
          </Field>
          <Field label="Your country" hint="A phone number typed or sent without a country code is read as belonging to this country.">
            <CountrySelect value={setup.defaultCountry} label="Your country" />
          </Field>
          <Field label="WhatsApp number for private feedback alerts">
            <input name="ownerPhone" defaultValue={setup.ownerPhone ?? ""} className={inputClass} inputMode="tel" placeholder="98111 22233 or +44 7700 900123" />
          </Field>
          <DelayInput seconds={setup.delaySeconds} label="Wait before sending (up to 24 hours)" />
        </ActionForm>
      </SettingsSection>

      <SettingsSection title="When details are missing" description="Some systems only send a phone number. These stand in for anything they leave out.">
        <ActionForm action={saveOwnDefaultsAction} submit="Save" after="keep" className="space-y-5">
          <Field label="What to call a customer when we have no name" hint='The message reads "Hi there" with the usual choice. A name that arrives later replaces it.'>
            <input name="customerName" defaultValue={setup.defaultCustomerName} maxLength={40} className={inputClass} placeholder="there" />
          </Field>
          <Field label="What to call the service when none is given" hint="Blank uses your business name.">
            <input name="serviceLabel" defaultValue={setup.defaultServiceLabel} maxLength={80} className={inputClass} />
          </Field>
        </ActionForm>
      </SettingsSection>
    </>
  );
}
