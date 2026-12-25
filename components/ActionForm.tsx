"use client";

import { startTransition, useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icons";
import { buttonClass, dangerClass, ghostClass, Notice } from "@/components/ui";
import type { Preview } from "@/lib/intake/preview";

/** What a server action tells the screen. `reveal` is for secrets and links that are shown once and never stored in plain text. */
export interface ActionState {
  error?: string;
  message?: string;
  reveal?: Array<{ label: string; value: string }>;
  /** The result of "what would happen if this was sent": what was read from a sample payload. */
  preview?: Preview;
}

export type FormAction = (state: ActionState, form: FormData) => Promise<ActionState>;

function Reveal({ items }: { items: NonNullable<ActionState["reveal"]> }) {
  const [copied, setCopied] = useState("");
  return (
    <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm">
      <p className="flex items-center gap-2 font-medium text-amber-900">
        <Icon name="key" className="h-4 w-4 shrink-0" />
        Copy this now. It is shown once and cannot be shown again.
      </p>
      {items.map((item) => (
        <div key={item.label} className="mt-3">
          <p className="text-xs font-medium uppercase tracking-wide text-amber-800">{item.label}</p>
          <div className="mt-1 flex flex-col items-stretch gap-2 sm:flex-row sm:items-start">
            <code className="block flex-1 break-all rounded-lg border border-amber-200 bg-white p-2.5 text-xs">{item.value}</code>
            <button
              type="button"
              className={ghostClass}
              onClick={() => {
                void navigator.clipboard.writeText(item.value).then(() => setCopied(item.label));
              }}
            >
              <Icon name={copied === item.label ? "check" : "doc"} className="h-4 w-4" />
              {copied === item.label ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

function PreviewBox({ preview }: { preview: Preview }) {
  return (
    <div className="mb-4 space-y-2 text-sm">
      <Notice tone={preview.verdict === "accepted" ? "green" : preview.verdict === "ignored" ? "amber" : "red"}>{preview.reason}</Notice>
      <dl className="grid grid-cols-1 gap-x-3 gap-y-0.5 rounded-xl border border-slate-200 p-3 sm:grid-cols-[11rem_1fr] sm:gap-y-1">
        {preview.rows.map((row) => (
          <div key={row.label} className="contents">
            <dt className="pt-1.5 text-slate-500 sm:pt-0">{row.label}</dt>
            <dd className="break-words font-medium text-slate-800">{row.value}</dd>
          </div>
        ))}
      </dl>
      {preview.paths.length ? (
        <details className="rounded-xl border border-slate-200 p-3">
          <summary className="cursor-pointer text-slate-700">Every value in the sample, with its path ({preview.paths.length})</summary>
          <ul className="mt-2 space-y-1 font-mono text-xs">
            {preview.paths.map((p) => (
              <li key={p.path} className="break-all">
                {p.path} = {p.value}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

export function ActionForm({
  action,
  children,
  submit,
  danger,
  quiet,
  confirm,
  className = "space-y-3",
  after,
}: {
  action: FormAction;
  children?: ReactNode;
  submit: string;
  danger?: boolean;
  /** An outlined button, for an action that is not the main one. */
  quiet?: boolean;
  confirm?: string;
  className?: string;
  /**
   * By default React empties a form once its action has run, even when the action failed. "keep" leaves what was typed
   * (settings; a typed password is still cleared once saved). "clear" empties the form only after a success.
   */
  after?: "keep" | "clear";
}) {
  const [state, formAction, pending] = useActionState<ActionState, FormData>(action, {});
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!after || state.error || !state.message) return;
    if (after === "clear") form.current?.reset();
    else form.current?.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach((box) => (box.value = ""));
  }, [state, after]);
  return (
    <form
      ref={form}
      action={formAction}
      className={className}
      onSubmit={(event) => {
        if (confirm && !window.confirm(confirm)) return event.preventDefault();
        if (after) {
          // Sent from here rather than by React, which would empty the boxes even after an error.
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          startTransition(() => formAction(data));
        }
      }}
    >
      {state.error ? <Notice tone="red">{state.error}</Notice> : null}
      {state.message ? <Notice tone="green">{state.message}</Notice> : null}
      {state.reveal ? <Reveal items={state.reveal} /> : null}
      {state.preview ? <PreviewBox preview={state.preview} /> : null}
      {children}
      <button type="submit" disabled={pending} className={`${danger ? dangerClass : quiet ? ghostClass : buttonClass} w-full sm:w-auto`}>
        {pending ? "Please wait..." : submit}
      </button>
    </form>
  );
}
