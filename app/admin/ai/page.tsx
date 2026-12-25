import { ActionForm } from "@/components/ActionForm";
import { AiFields } from "@/components/AiFields";
import { Badge, Card, Notice, PageTitle } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { loadPlatformAiStatus } from "@/lib/ai/platform";
import { providerLabel } from "@/lib/ai/providers";
import { savePlatformAiAction, testPlatformAiAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function PlatformAi() {
  const admin = await requireAdmin();
  const status = await loadPlatformAiStatus(admin.db);
  return (
    <>
      <PageTitle description="The AI service every business uses unless it sets up one of its own.">AI service</PageTitle>
      <Card title="Platform default">
        <p className="mb-3 text-sm text-gray-600">
          {status.configured ? (
            <>
              Set up: <Badge tone="green">{providerLabel(status.provider)}</Badge>
              {status.model ? <> using <code>{status.model}</code></> : null}
              {status.source === "environment" ? " (from the server&apos;s GEMINI_API_KEY setting; saving here replaces it)." : "."}
            </>
          ) : (
            "Nothing is set up, so businesses without their own key get a plain summary of private feedback."
          )}{" "}
          Each business can still use its own service and key from its page or from its owner&apos;s Settings. Any service in the list works: Gemini, Claude, ChatGPT, Grok, Groq, Perplexity, Mistral, DeepSeek or OpenRouter.
        </p>
        <ActionForm action={savePlatformAiAction} submit="Save">
          <AiFields provider={status.provider} model={status.model} fallbackModel={status.fallbackModel} hasKey={status.source === "dashboard"} removeLabel="Remove the saved platform key" keyLabel="API key" />
        </ActionForm>
      </Card>
      <Card title="Check it works">
        <p className="mb-3 text-sm text-gray-600">Sends one made-up note through the platform service and shows what came back.</p>
        <ActionForm action={testPlatformAiAction} submit="Test it" />
      </Card>
      <Notice tone="amber">Private feedback text (with phone numbers and email addresses removed) is sent to the service you choose. Some free plans let the provider use submitted text to improve its products, so check the provider&apos;s terms before using a free key for real customers.</Notice>
    </>
  );
}
