import { ActionForm } from "@/components/ActionForm";
import { Badge, Card, inputClass, Notice, PageTitle } from "@/components/ui";
import { requireTenantUser } from "@/lib/auth/session";
import { loadSetup } from "@/lib/dashboard/context";
import { OWNER_MAX_DELAY_MINUTES } from "@/lib/settings";
import { saveOwnSettingsAction, setOwnSendingAction } from "../actions";

export default async function Settings() {
  const user = await requireTenantUser({ owner: true });
  const setup = await loadSetup(user.db, user.tenantId);
  return (
    <>
      <PageTitle>Settings</PageTitle>
      <Card title="Sending">
        <p className="mb-3 text-sm">
          Review requests are currently <Badge tone={setup.sendingOn ? "green" : "amber"}>{setup.sendingOn ? "on" : "off"}</Badge>.{" "}
          {setup.sendingOn ? "Turning them off holds new customers until you turn them on again." : "While they are off, new customers are saved and held. Turning them on sends the held ones after the usual delay."}
        </p>
        {!setup.senderReady ? <Notice tone="amber">WhatsApp is not set up for your account yet, so held requests stay held. Your CreatPix contact does this.</Notice> : null}
        <ActionForm action={setOwnSendingAction} submit={setup.sendingOn ? "Turn off" : "Turn on"} danger={setup.sendingOn}>
          <input type="hidden" name="on" value={setup.sendingOn ? "0" : "1"} />
        </ActionForm>
      </Card>
      <Card title="Your details">
        <ActionForm action={saveOwnSettingsAction} submit="Save">
          <label className="block text-sm font-medium">
            Google Place ID (or paste your Google review link)
            <input name="placeId" defaultValue={setup.placeId ?? ""} className={inputClass} placeholder="ChIJ..." />
            <span className="mt-1 block text-xs font-normal text-gray-500">The review button opens this business&apos;s Google review form.</span>
          </label>
          <label className="block text-sm font-medium">
            WhatsApp number for private feedback alerts (with country code)
            <input name="ownerPhone" defaultValue={setup.ownerPhone ?? ""} className={inputClass} placeholder="919811122233" />
          </label>
          <label className="block text-sm font-medium">
            Wait before sending (minutes, 0 to {OWNER_MAX_DELAY_MINUTES})
            <input name="delayMinutes" type="number" min={0} max={OWNER_MAX_DELAY_MINUTES} defaultValue={setup.delayMinutes} className={inputClass} />
          </label>
          <label className="block text-sm font-medium">
            Language
            <select name="language" defaultValue={setup.language} className={inputClass}>
              <option value="en">English</option>
              <option value="hi">Hindi</option>
              <option value="gu">Gujarati</option>
            </select>
          </label>
        </ActionForm>
      </Card>
    </>
  );
}
