"use client";

import { useActionState } from "react";
import { buttonClass, inputClass } from "@/components/ui";
import { acceptInviteAction, type AcceptState } from "./actions";

export function AcceptForm({ token, email, askName }: { token: string; email: string; askName: boolean }) {
  const [state, action, pending] = useActionState<AcceptState, FormData>(acceptInviteAction, {});
  return (
    <form action={action} className="mt-6 space-y-4">
      <input type="hidden" name="token" value={token} />
      {state.error ? (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-900">
          {state.error}
        </p>
      ) : null}
      <p className="text-sm text-gray-600">Email: {email}</p>
      {askName ? (
        <label className="block text-sm font-medium">
          Your name
          <input name="name" required maxLength={80} autoComplete="name" className={inputClass} />
        </label>
      ) : null}
      <label className="block text-sm font-medium">
        New password
        <input name="password" type="password" required minLength={12} maxLength={128} autoComplete="new-password" className={inputClass} />
        <span className="mt-1 block text-xs font-normal text-gray-500">At least 12 characters. A few words in a row works well.</span>
      </label>
      <button type="submit" disabled={pending} className={`${buttonClass} w-full`}>
        {pending ? "Please wait..." : "Save password"}
      </button>
    </form>
  );
}
