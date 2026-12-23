"use server";

import { redirect } from "next/navigation";
import { acceptInvite } from "@/lib/auth/invites";
import { getAppDb } from "@/lib/db/app";
import { clientKey, hit } from "@/lib/ratelimit";
import { headers } from "next/headers";

export interface AcceptState {
  error?: string;
}

export async function acceptInviteAction(_previous: AcceptState, form: FormData): Promise<AcceptState> {
  const db = getAppDb();
  const request = new Request("http://internal", { headers: await headers() });
  // A link is a secret, but a person could still hammer it with password guesses for the policy check; slow that down.
  const limited = await hit(db, `accept:${clientKey(request)}`, 20, 15 * 60);
  if (!limited.allowed) return { error: "Too many tries. Please wait a few minutes." };

  const result = await acceptInvite(db, String(form.get("token") ?? ""), { name: String(form.get("name") ?? ""), password: String(form.get("password") ?? "") });
  if (!result.ok) return { error: result.message };
  redirect(result.kind === "invite" ? "/login?accepted=1" : "/login?reset=1");
}
