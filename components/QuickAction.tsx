"use client";

import { useActionState } from "react";
import type { ActionState, FormAction } from "@/components/ActionForm";
import { Icon, type IconName } from "@/components/Icons";
import { buttonClass, dangerClass, ghostClass } from "@/components/ui";

/** One button that runs a server action with a few fixed values: "Mark paid" in a row, "Mark resolved" on a card. */
export function QuickAction({
  action,
  fields,
  label,
  icon,
  tone = "ghost",
  confirm,
}: {
  action: FormAction;
  fields: Record<string, string>;
  label: string;
  icon?: IconName;
  tone?: "primary" | "ghost" | "danger";
  confirm?: string;
}) {
  const [state, formAction, pending] = useActionState<ActionState, FormData>(action, {});
  const style = tone === "primary" ? buttonClass : tone === "danger" ? dangerClass : ghostClass;
  return (
    <form
      action={formAction}
      className="inline-flex flex-col items-start gap-1"
      onSubmit={(event) => {
        if (confirm && !window.confirm(confirm)) event.preventDefault();
      }}
    >
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <button type="submit" disabled={pending} className={`${style} whitespace-nowrap !px-3 !py-1.5`}>
        {icon ? <Icon name={icon} className="h-4 w-4" /> : null}
        {pending ? "Please wait…" : label}
      </button>
      {state.error ? (
        <span role="alert" className="max-w-[18rem] text-left text-xs text-rose-700">
          {state.error}
        </span>
      ) : state.message ? (
        <span role="status" className="max-w-[18rem] text-left text-xs text-emerald-700">
          {state.message}
        </span>
      ) : null}
    </form>
  );
}
