"use client";

import { useActionState } from "react";
import { buttonClass, inputClass, Notice } from "@/components/ui";
import { acceptInviteAction, type AcceptState } from "./actions";

export function AcceptForm({ token, email, askName }: { token: string; email: string; askName: boolean }) {
  const [state, action, pending] = useActionState<AcceptState, FormData>(acceptInviteAction, {});
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      {state.error ? <Notice tone="red">{state.error}</Notice> : null}
      <p className="rounded-xl bg-slate-100 px-3.5 py-2.5 text-sm text-slate-700">
        <span className="text-slate-500">Email </span>
        {email}
      </p>
      {askName ? (
        <label className="block text-sm font-medium text-slate-800">
          Your name
          <input name="name" required maxLength={80} autoComplete="name" className={inputClass} />
        </label>
      ) : null}
      <label className="block text-sm font-medium text-slate-800">
        New password
        <input name="password" type="password" required minLength={12} maxLength={128} autoComplete="new-password" className={inputClass} />
        <span className="mt-1.5 block text-xs font-normal text-slate-500">At least 12 characters. A few words in a row works well.</span>
      </label>
      <button type="submit" disabled={pending} className={`${buttonClass} w-full`}>
        {pending ? "Please wait..." : "Save password"}
      </button>
    </form>
  );
}
