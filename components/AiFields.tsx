import { Field, Switch } from "@/components/forms";
import { Badge, inputClass } from "@/components/ui";
import { DEFAULT_PROVIDER, PROVIDERS, providerLabel, type ProviderId } from "@/lib/ai/providers";

/**
 * The same AI fields on every screen that sets an AI service: the super admin's platform page, the super admin's business
 * page and the owner's Settings. Put it inside a form; the server action reads provider, key, model, fallbackModel,
 * removeKey and (when shown) enabled.
 */
export function AiFields({
  provider,
  model,
  fallbackModel,
  hasKey,
  showEnabled,
  enabled = true,
  removeLabel,
  keyLabel = "API key",
}: {
  provider: ProviderId | null;
  model: string | null;
  fallbackModel: string | null;
  hasKey: boolean;
  showEnabled?: boolean;
  enabled?: boolean;
  removeLabel?: string;
  keyLabel?: string;
}) {
  return (
    <div className="space-y-5">
      {showEnabled ? <Switch name="enabled" label="AI summaries" hint="Summarises private feedback, rates how urgent it is and writes the reply." defaultChecked={enabled} /> : null}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="AI service">
          <select name="provider" defaultValue={provider ?? DEFAULT_PROVIDER} className={inputClass}>
            {PROVIDERS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label={
            <>
              {keyLabel} {hasKey ? <Badge tone="green">saved</Badge> : <Badge>none yet</Badge>}
            </>
          }
          hint={hasKey ? "A key is saved and hidden for safety. Leave blank to keep it, or type a new one to replace it." : "Stored encrypted and never shown again."}
        >
          <input name="key" type="password" autoComplete="new-password" spellCheck={false} className={inputClass} placeholder={hasKey ? "\u2022".repeat(24) : "Paste the key here"} />
        </Field>
        <Field label="Model" hint="Blank uses the service's default.">
          <input name="model" defaultValue={model ?? ""} className={inputClass} autoComplete="off" spellCheck={false} />
        </Field>
        <Field label="Fallback model" hint="Optional. Tried if the first one fails.">
          <input name="fallbackModel" defaultValue={fallbackModel ?? ""} className={inputClass} autoComplete="off" spellCheck={false} />
        </Field>
      </div>
      <details className="text-xs text-slate-500">
        <summary className="cursor-pointer select-none font-medium text-slate-600">Default model for each service</summary>
        <ul className="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2">
          {PROVIDERS.map((p) => (
            <li key={p.id}>
              {p.label}: <code>{p.defaultModel}</code>
            </li>
          ))}
        </ul>
        <p className="mt-2">Model names change over time. If a service rejects the default, type a current one from its documentation.</p>
      </details>
      {hasKey && removeLabel ? (
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" name="removeKey" className="h-4 w-4 rounded border-slate-300 text-rose-600" /> {removeLabel}
        </label>
      ) : null}
    </div>
  );
}

/** One sentence on which service a business ends up using. */
export function aiLine(status: { enabled: boolean; hasOwnKey: boolean; provider: ProviderId | null; model: string | null; platform: { configured: boolean; provider: ProviderId | null; model: string | null }; via: string }): string {
  if (!status.enabled) return "AI summaries are off. Private feedback gets a plain summary.";
  if (status.hasOwnKey) return `Using this business's own ${providerLabel(status.provider)}${status.model ? ` (${status.model})` : ""}.`;
  if (status.platform.configured) return `Using the platform's ${providerLabel(status.platform.provider)}${status.platform.model ? ` (${status.platform.model})` : ""}.`;
  return "No AI service is set up anywhere, so private feedback gets a plain summary.";
}
