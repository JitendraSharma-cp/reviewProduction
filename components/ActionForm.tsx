"use client";

import { useActionState, useState, type ReactNode } from "react";
import { buttonClass, ghostClass, Notice } from "@/components/ui";

/** What a server action tells the screen. `reveal` is for secrets and links that are shown once and never stored in plain text. */
export interface ActionState {
  error?: string;
  message?: string;
  reveal?: Array<{ label: string; value: string }>;
}

export type FormAction = (state: ActionState, form: FormData) => Promise<ActionState>;

function Reveal({ items }: { items: NonNullable<ActionState["reveal"]> }) {
  const [copied, setCopied] = useState("");
  return (
    <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
      <p className="font-medium text-amber-900">Copy this now. It is shown once and cannot be shown again.</p>
      {items.map((item) => (
        <div key={item.label} className="mt-2">
          <p className="text-xs uppercase tracking-wide text-amber-800">{item.label}</p>
          <div className="flex items-start gap-2">
            <code className="block flex-1 break-all rounded bg-white p-2 text-xs">{item.value}</code>
            <button
              type="button"
              className={ghostClass}
              onClick={() => {
                void navigator.clipboard.writeText(item.value).then(() => setCopied(item.label));
              }}
            >
              {copied === item.label ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function ActionForm({ action, children, submit, danger, confirm, className = "space-y-3" }: { action: FormAction; children?: ReactNode; submit: string; danger?: boolean; confirm?: string; className?: string }) {
  const [state, formAction, pending] = useActionState<ActionState, FormData>(action, {});
  return (
    <form
      action={formAction}
      className={className}
      onSubmit={(event) => {
        if (confirm && !window.confirm(confirm)) event.preventDefault();
      }}
    >
      {state.error ? <Notice tone="red">{state.error}</Notice> : null}
      {state.message ? <Notice tone="green">{state.message}</Notice> : null}
      {state.reveal ? <Reveal items={state.reveal} /> : null}
      {children}
      <button type="submit" disabled={pending} className={danger ? `${ghostClass} border-red-300 text-red-800` : buttonClass}>
        {pending ? "Please wait..." : submit}
      </button>
    </form>
  );
}
