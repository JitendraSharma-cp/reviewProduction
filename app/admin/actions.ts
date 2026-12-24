"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/components/ActionForm";
import { adminActor, createTenant, deleteTenant, deleteUser, inviteMember, inviteSuperAdmin, renameTenant, resetLinkFor, rotateSourceSecret, saveSource, saveWhatsapp, setMemberActive, setTenantStatus } from "@/lib/admin/tenants";
import { replayStoredEvent } from "@/lib/admin/replay";
import { requireAdmin } from "@/lib/auth/session";
import { getAdminPool } from "@/lib/db/app";
import { ADMIN_MAX_DELAY_MINUTES, saveSettings, setSending } from "@/lib/settings";

// Every action starts by checking the super admin session again: a page being hidden is not protection, and an action can be
// called directly. The business always comes from the form and is checked as a UUID by the library; the connection is the
// admin role, which only this file reaches after requireAdmin().

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const text = (form: FormData, name: string) => String(form.get(name) ?? "");
const tenantOf = (form: FormData) => {
  const id = text(form, "tenantId");
  if (!UUID.test(id)) throw new Error("Missing business.");
  return id;
};
const fail = (error: unknown): ActionState => ({ error: error instanceof Error ? error.message : "Something went wrong." });

export async function createTenantAction(_: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  try {
    const made = await createTenant(admin.db, getAdminPool(), text(form, "name"), adminActor(admin.userId));
    revalidatePath("/admin/tenants");
    const base = (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
    return {
      message: `Business created. Sending is off until you turn it on. Open it from the list to finish setting it up.`,
      reveal: made.webhookKey && made.webhookSecret ? [{ label: "Webhook URL", value: `${base}/api/w/${made.webhookKey}` }, { label: "Webhook secret (header x-webhook-secret)", value: made.webhookSecret }] : undefined,
    };
  } catch (error) {
    return fail(error);
  }
}

export async function saveSettingsAction(_: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  try {
    const result = await saveSettings(admin.db, tenantOf(form), { placeId: text(form, "placeId"), ownerPhone: text(form, "ownerPhone"), delayMinutes: text(form, "delayMinutes") }, adminActor(admin.userId), { maxDelayMinutes: ADMIN_MAX_DELAY_MINUTES });
    revalidatePath(`/admin/tenants/${text(form, "tenantId")}`);
    return result.ok ? { message: "Settings saved." } : { error: result.error };
  } catch (error) {
    return fail(error);
  }
}

export async function setSendingAction(_: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  try {
    const on = text(form, "on") === "1";
    const result = await setSending(admin.db, tenantOf(form), on, adminActor(admin.userId));
    revalidatePath(`/admin/tenants/${text(form, "tenantId")}`);
    if (!result.ok) return { error: result.error };
    return { message: on ? `Sending is on.${result.released ? ` ${result.released} held request(s) were released.` : ""}` : "Sending is off. New requests are held." };
  } catch (error) {
    return fail(error);
  }
}

export async function setStatusAction(_: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  try {
    const status = text(form, "status") === "paused" ? "paused" : "active";
    await setTenantStatus(admin.db, tenantOf(form), status, adminActor(admin.userId));
    revalidatePath("/admin/tenants");
    revalidatePath(`/admin/tenants/${text(form, "tenantId")}`);
    return { message: status === "paused" ? "Business paused. Its people can no longer sign in and customer links stop working." : "Business resumed." };
  } catch (error) {
    return fail(error);
  }
}

export async function saveWhatsappAction(_: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  try {
    const result = await saveWhatsapp(admin.db, tenantOf(form), { mode: text(form, "mode"), clientTemplate: text(form, "clientTemplate"), alertTemplate: text(form, "alertTemplate"), phoneNumberId: text(form, "phoneNumberId"), token: text(form, "token") }, adminActor(admin.userId));
    revalidatePath(`/admin/tenants/${text(form, "tenantId")}`);
    return result.ok ? { message: "WhatsApp settings saved." } : { error: result.error };
  } catch (error) {
    return fail(error);
  }
}

export async function rotateSecretAction(_: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  try {
    const rotated = await rotateSourceSecret(admin.db, tenantOf(form), text(form, "sourceId"), adminActor(admin.userId));
    if (!rotated) return { error: "That source has no secret to replace." };
    const base = (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
    return { message: "New secret made. The old one has stopped working.", reveal: [{ label: "Webhook URL", value: `${base}/api/w/${rotated.publicKey}` }, { label: "New secret (header x-webhook-secret)", value: rotated.secret }] };
  } catch (error) {
    return fail(error);
  }
}

export async function saveSourceAction(_: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  try {
    let fieldMapping: unknown = {};
    let triggerRule: unknown = {};
    try {
      fieldMapping = JSON.parse(text(form, "fieldMapping") || "{}");
      triggerRule = JSON.parse(text(form, "triggerRule") || "{}");
    } catch {
      return { error: "The mapping and the trigger rule must be valid JSON." };
    }
    const result = await saveSource(admin.db, tenantOf(form), text(form, "sourceId"), { enabled: form.get("enabled") === "on", defaultCountry: text(form, "defaultCountry") || "IN", fieldMapping, triggerRule }, adminActor(admin.userId));
    revalidatePath(`/admin/tenants/${text(form, "tenantId")}`);
    return result.ok ? { message: "Source saved." } : { error: result.error };
  } catch (error) {
    return fail(error);
  }
}

export async function inviteAction(_: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  try {
    const result = await inviteMember(admin.db, tenantOf(form), { email: text(form, "email"), role: text(form, "role") }, adminActor(admin.userId));
    if (!result.ok) return { error: result.error };
    return { message: `Invite made. It works once and expires ${result.expiresAt.toLocaleDateString("en-GB")}. Send it to ${text(form, "email")} yourself.`, reveal: [{ label: "Invite link", value: result.url }] };
  } catch (error) {
    return fail(error);
  }
}

export async function resetLinkAction(_: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  try {
    const result = await resetLinkFor(admin.db, tenantOf(form), text(form, "userId"), adminActor(admin.userId));
    if (!result.ok) return { error: result.error };
    return { message: "Reset link made. It works once and expires in 24 hours.", reveal: [{ label: "Password reset link", value: result.url }] };
  } catch (error) {
    return fail(error);
  }
}

export async function memberActiveAction(_: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  try {
    const active = text(form, "active") === "1";
    await setMemberActive(admin.db, tenantOf(form), text(form, "userId"), active, adminActor(admin.userId));
    revalidatePath(`/admin/tenants/${text(form, "tenantId")}`);
    return { message: active ? "Person enabled." : "Person disabled. They are signed out of the dashboard on their next click." };
  } catch (error) {
    return fail(error);
  }
}

export async function renameTenantAction(_: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  try {
    const result = await renameTenant(admin.db, tenantOf(form), text(form, "name"), adminActor(admin.userId));
    revalidatePath("/admin", "layout");
    return result.ok ? { message: "Name saved." } : { error: result.error };
  } catch (error) {
    return fail(error);
  }
}

export async function deleteTenantAction(_: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  let result;
  try {
    result = await deleteTenant(admin.db, tenantOf(form), text(form, "typedName"), adminActor(admin.userId));
  } catch (error) {
    return fail(error);
  }
  if (!result.ok) return { error: result.error };
  revalidatePath("/admin", "layout");
  redirect("/admin/tenants");
}

export async function deleteUserAction(_: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  try {
    const tenantId = text(form, "tenantId");
    const result = await deleteUser(admin.db, text(form, "userId"), admin.userId, UUID.test(tenantId) ? tenantId : undefined);
    revalidatePath("/admin", "layout");
    return result.ok ? { message: "Person deleted." } : { error: result.error };
  } catch (error) {
    return fail(error);
  }
}

export async function inviteSuperAdminAction(_: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  try {
    const result = await inviteSuperAdmin(admin.db, text(form, "email"), admin.userId);
    if (!result.ok) return { error: result.error };
    return { message: `Invite made. It works once and expires ${result.expiresAt.toLocaleDateString("en-GB")}. Send it to ${text(form, "email")} yourself.`, reveal: [{ label: "Invite link", value: result.url }] };
  } catch (error) {
    return fail(error);
  }
}

export async function replayAction(_: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  try {
    const result = await replayStoredEvent(admin.db, tenantOf(form), text(form, "eventId"), adminActor(admin.userId));
    revalidatePath(`/admin/tenants/${text(form, "tenantId")}/events`);
    if (!result) return { error: "That event or its source no longer exists." };
    return { message: `Replayed: ${result.outcome}${"reason" in result ? ` (${result.reason})` : ""}.` };
  } catch (error) {
    return fail(error);
  }
}
