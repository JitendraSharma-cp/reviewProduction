"use client";

import { startTransition, useActionState, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import type { ActionState, FormAction } from "@/components/ActionForm";
import { FeedbackFormView } from "@/components/FeedbackFormView";
import { FormHeader } from "@/components/FormHeader";
import { Switch } from "@/components/forms";
import { Icon } from "@/components/Icons";
import { buttonClass, ghostClass, inputClass, Notice } from "@/components/ui";
import { ACCENTS, accentOf, cleanFormConfig, DEFAULT_FORM, FIELD_LIMITS, QUICK_COUNT, QUICK_LIMIT, quickMessagesFor, resolveForm, TEXT_FIELDS, type AiQuickCache, type BusinessType, type FormConfig, type TextField } from "@/lib/form";

/**
 * Settings for the private feedback form, with the customer's page drawn next to it as it changes. An empty box means the
 * standard words, shown greyed out in the box.
 */

const LABELS: Record<TextField, string> = {
  heading: "Heading",
  intro: "Line under the heading",
  placeholder: "Hint inside the message box",
  submitLabel: "Send button",
  googleText: "Line on the Google card",
  googleButton: "Google button",
  thankTitle: "Thank-you heading",
  thankBody: "Thank-you message",
};

const readConfig = (data: FormData): FormConfig =>
  cleanFormConfig({
    ...Object.fromEntries(TEXT_FIELDS.map((field) => [field, data.get(field)])),
    quickMessages: data.getAll("quickMessages"),
    showGoogle: data.get("showGoogle") === "on",
    accent: data.get("accent"),
  });

function Block({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-card sm:p-6">
      <h2 className="text-base font-semibold text-slate-900">{title}</h2>
      {description ? <p className="mt-0.5 text-sm text-slate-500">{description}</p> : null}
      <div className="mt-4 space-y-4">{children}</div>
    </section>
  );
}

export function FormBuilder({
  action,
  suggest,
  config,
  autoReply,
  businessType,
  aiQuick,
  business,
  service,
  replyTemplateSet,
  resolvedTemplateSet,
  tenantId,
}: {
  action: FormAction;
  suggest: () => Promise<{ messages: string[] } | { error: string }>;
  config: FormConfig;
  autoReply: boolean;
  businessType: BusinessType;
  aiQuick: AiQuickCache | null;
  business: string;
  service: string;
  replyTemplateSet: boolean;
  resolvedTemplateSet: boolean;
  tenantId?: string;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [live, setLive] = useState(config);
  const [ai, setAi] = useState(aiQuick);
  const [suggestError, setSuggestError] = useState("");
  const [suggesting, startSuggest] = useTransition();
  const [state, save, saving] = useActionState<ActionState, FormData>(action, {});

  const sync = () => {
    if (form.current) setLive(readConfig(new FormData(form.current)));
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    // Submitted by hand, so the browser does not clear the boxes afterwards.
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => save(data));
  };
  const field = (name: string) => form.current?.elements.namedItem(name) as HTMLInputElement | null;
  const quickBoxes = () => Array.from(form.current?.querySelectorAll<HTMLInputElement>('input[name="quickMessages"]') ?? []);

  const askAi = () =>
    startSuggest(async () => {
      setSuggestError("");
      const result = await suggest();
      if ("error" in result) return setSuggestError(result.error);
      quickBoxes().forEach((box, index) => {
        box.value = result.messages[index] ?? "";
      });
      setAi({ messages: result.messages, at: new Date().toISOString(), forType: businessType });
      sync();
    });
  const reset = () => {
    for (const name of TEXT_FIELDS) {
      const box = field(name);
      if (box) box.value = "";
    }
    quickBoxes().forEach((box) => (box.value = ""));
    sync();
  };

  const view = resolveForm(live, businessType, ai, { name: "Asha", business, service });
  const standard = quickMessagesFor({}, businessType, ai);
  const textBox = (name: TextField, multiline = false) => (
    <label key={name} className="block text-sm font-medium text-slate-800">
      {LABELS[name]}
      {multiline ? (
        <textarea name={name} defaultValue={config[name] ?? ""} rows={2} maxLength={FIELD_LIMITS[name]} placeholder={DEFAULT_FORM[name]} className={inputClass} />
      ) : (
        <input name={name} defaultValue={config[name] ?? ""} maxLength={FIELD_LIMITS[name]} placeholder={DEFAULT_FORM[name]} className={inputClass} />
      )}
    </label>
  );

  return (
    <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <form ref={form} onChange={sync} onSubmit={submit} className="space-y-5">
        {tenantId ? <input type="hidden" name="tenantId" value={tenantId} /> : null}

        <Block title="Colour" description="Used for the button and highlights on the customer's page.">
          <div className="flex flex-wrap gap-3" role="radiogroup" aria-label="Colour">
            {ACCENTS.map((accent) => (
              <label key={accent.id} className="cursor-pointer text-center">
                <input type="radio" name="accent" value={accent.id} defaultChecked={accentOf(config.accent).id === accent.id} className="peer sr-only" />
                <span className="flex h-10 w-10 items-center justify-center rounded-full ring-offset-2 transition peer-checked:ring-2 peer-checked:ring-slate-900 peer-focus-visible:ring-2 peer-focus-visible:ring-brand-500">
                  <span className={`h-8 w-8 rounded-full ${accent.dot}`} />
                </span>
                <span className="mt-1 block text-xs text-slate-500">{accent.label}</span>
              </label>
            ))}
          </div>
        </Block>

        <Block title="Words" description={<>You can use {"{name}"}, {"{business}"} and {"{service}"}.</>}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">{textBox("heading")}</div>
            <div className="sm:col-span-2">{textBox("intro", true)}</div>
            {textBox("placeholder")}
            {textBox("submitLabel")}
          </div>
        </Block>

        <Block
          title="One-tap messages"
          description={`${QUICK_COUNT} short messages a customer can tap instead of typing. Leave them blank and ${standard.source === "ai" ? "the AI's" : "standard"} ones are shown.`}
        >
          <div className="space-y-2">
            {Array.from({ length: QUICK_COUNT }, (_, index) => (
              <div key={index} className="flex items-center gap-2">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600">{index + 1}</span>
                <input name="quickMessages" defaultValue={config.quickMessages?.[index] ?? ""} maxLength={QUICK_LIMIT} placeholder={standard.messages[index]} aria-label={`One-tap message ${index + 1}`} className={`${inputClass} !mt-0`} />
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={askAi} disabled={suggesting} className={ghostClass}>
              <Icon name="sparkles" className="h-4 w-4 text-brand-600" />
              {suggesting ? "Asking the AI…" : "Suggest with AI"}
            </button>
            {suggestError ? (
              <span role="alert" className="text-sm text-rose-700">
                {suggestError}
              </span>
            ) : null}
          </div>
        </Block>

        <Block title="Google review card" description="Shown under the form, for anyone who would rather leave a public review.">
          <Switch name="showGoogle" label="Show the Google card" defaultChecked={config.showGoogle !== false} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {textBox("googleText")}
            {textBox("googleButton")}
          </div>
        </Block>

        <Block title="After they send">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {textBox("thankTitle")}
            <div className="sm:col-span-2">{textBox("thankBody", true)}</div>
          </div>
          <Switch name="autoReply" label="Send an automatic apology on WhatsApp" hint="The AI writes a short, safe apology (a standard one if it can't). You are alerted either way." defaultChecked={autoReply} />
          {!replyTemplateSet ? <Notice tone="blue">The automatic apology needs an approved WhatsApp template. Until your provider sets it up, nothing is sent to the customer.</Notice> : null}
          {!resolvedTemplateSet ? <Notice tone="blue">The &quot;resolved, please review us&quot; message needs its own approved template too.</Notice> : null}
        </Block>

        <div className="sticky bottom-3 z-10 flex flex-wrap items-center gap-x-3 rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-pop backdrop-blur">
          <div className="w-full min-w-0 text-sm sm:w-auto sm:flex-1" aria-live="polite">
            {state.error ? (
              <span className="mb-2 block text-rose-700 sm:mb-0">{state.error}</span>
            ) : state.message ? (
              <span className="mb-2 block text-emerald-700 sm:mb-0">{state.message}</span>
            ) : (
              <span className="hidden text-slate-500 sm:inline">Changes show in the preview before you save.</span>
            )}
          </div>
          <button type="button" onClick={reset} className={`${ghostClass} flex-1 sm:flex-none`}>
            Use standard words
          </button>
          <button type="submit" disabled={saving} className={`${buttonClass} flex-1 sm:flex-none`}>
            {saving ? "Saving…" : "Save form"}
          </button>
        </div>
      </form>

      <aside className="xl:sticky xl:top-6" aria-label="Preview">
        <p className="mb-2 text-center text-xs font-semibold uppercase tracking-wide text-slate-500">Customer&apos;s phone</p>
        <div className="mx-auto w-full max-w-[21rem] overflow-hidden rounded-[2.5rem] border-[10px] border-slate-900 bg-slate-50 shadow-pop">
          <div className={`thin-scroll h-[38rem] overflow-y-auto bg-gradient-to-b via-slate-50 to-slate-50 px-3 py-6 ${accentOf(view.accentId).wash}`}>
            <FormHeader business={business} accentId={view.accentId} />
            <FeedbackFormView view={view} googleHref="#" preview />
          </div>
        </div>
      </aside>
    </div>
  );
}
