"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/components/ActionForm";
import { requireTenantUser } from "@/lib/auth/session";
import { connectSheet, webhookUrl } from "@/lib/dashboard/sheet";
import { baseUrl } from "@/lib/dashboard/context";
import { quickAdd } from "@/lib/intake/quickadd";
import { OWNER_MAX_DELAY_MINUTES, saveSettings, setSending } from "@/lib/settings";

// The business always comes from the signed-in person's membership, never from the form, so no field can point these at
// another business. Staff may add customers; everything else needs an owner.

const text = (form: FormData, name: string) => String(form.get(name) ?? "");
const fail = (error: unknown): ActionState => ({ error: error instanceof Error ? error.message : "Something went wrong." });

export async function quickAddAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireTenantUser();
  try {
    const result = await quickAdd(user.db, user.tenantId, { name: text(form, "name"), phone: text(form, "phone"), service: text(form, "service") || undefined });
    if (!result.ok) return { error: result.error };
    revalidatePath("/app/requests");
    switch (result.result.outcome) {
      case "accepted":
        return { message: result.result.held ? "Saved. It is held until sending is turned on in Settings." : "Added. The message goes out after the usual delay." };
      case "duplicate":
        return { message: "That customer was just added. Nothing more was done." };
      case "held":
      case "ignored":
        return { error: result.result.reason };
      case "rejected":
        return { error: result.result.reason };
    }
  } catch (error) {
    return fail(error);
  }
}

export async function saveOwnSettingsAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireTenantUser({ owner: true });
  try {
    const result = await saveSettings(user.db, user.tenantId, { placeId: text(form, "placeId"), ownerPhone: text(form, "ownerPhone"), delayMinutes: text(form, "delayMinutes"), language: text(form, "language") || "en" }, `user:${user.userId}`, { maxDelayMinutes: OWNER_MAX_DELAY_MINUTES });
    revalidatePath("/app");
    revalidatePath("/app/settings");
    return result.ok ? { message: "Settings saved." } : { error: result.error };
  } catch (error) {
    return fail(error);
  }
}

export async function setOwnSendingAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireTenantUser({ owner: true });
  try {
    const on = text(form, "on") === "1";
    const result = await setSending(user.db, user.tenantId, on, `user:${user.userId}`);
    revalidatePath("/app");
    revalidatePath("/app/settings");
    if (!result.ok) return { error: result.error };
    return { message: on ? `Sending is on.${result.released ? ` ${result.released} waiting request(s) were released.` : ""}` : "Sending is off. New customers are saved and held." };
  } catch (error) {
    return fail(error);
  }
}

export async function connectSheetAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireTenantUser({ owner: true });
  try {
    const rotate = text(form, "rotate") === "1";
    const sheet = await connectSheet(user.db, user.tenantId, `user:${user.userId}`, { rotate });
    revalidatePath("/app/sheet");
    if (!sheet.secret) return { message: "Your sheet is already connected." };
    return {
      message: sheet.created ? "Connected. Use these two values in the sheet script." : "New secret made. The old one has stopped working: update the sheet script.",
      reveal: [
        { label: "WEBHOOK_URL", value: webhookUrl(baseUrl(), sheet.publicKey) },
        { label: "WEBHOOK_SECRET", value: sheet.secret },
      ],
    };
  } catch (error) {
    return fail(error);
  }
}
