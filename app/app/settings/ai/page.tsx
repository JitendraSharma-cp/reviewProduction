import { ActionForm } from "@/components/ActionForm";
import { AiFields, aiLine } from "@/components/AiFields";
import { SettingsSection } from "@/components/ui";
import { loadAiStatus } from "@/lib/ai/config";
import { requireTenantUser } from "@/lib/auth/session";
import { saveOwnAiAction, testOwnAiAction } from "../../actions";

export default async function AiSettings() {
  const user = await requireTenantUser({ owner: true });
  const ai = await loadAiStatus(user.db, user.tenantId);
  return (
    <>
      <SettingsSection
        title="AI"
        description="Summarises private feedback, suggests your one-tap messages and writes the apology. You can use any AI service you have a key for, such as Gemini, Claude, ChatGPT or Grok."
      >
        <p className="mb-4 rounded-xl bg-slate-50 p-3 text-sm text-slate-600">
          {aiLine(ai)} If AI is off or unavailable, a plain summary and standard messages are used, and you are still alerted.
        </p>
        <ActionForm action={saveOwnAiAction} submit="Save" after="keep" className="space-y-4">
          <AiFields provider={ai.provider} model={ai.model} fallbackModel={ai.fallbackModel} hasKey={ai.hasOwnKey} showEnabled enabled={ai.enabled} removeLabel="Remove my key and use the shared service" keyLabel="Your API key" />
        </ActionForm>
      </SettingsSection>
      <SettingsSection title="Check it works" description="Sends one made-up note through the settings above, to check the key and the model.">
        <ActionForm action={testOwnAiAction} submit="Test it" />
      </SettingsSection>
    </>
  );
}
