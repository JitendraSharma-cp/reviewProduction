"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import type { ActionState } from "@/components/ActionForm";
import { requireTenantUser } from "@/lib/auth/session";
import { connectSheet, webhookUrl } from "@/lib/dashboard/sheet";
import { baseUrl } from "@/lib/dashboard/context";
import { quickAdd } from "@/lib/intake/quickadd";
import { loadAiConfig, testAi } from "@/lib/ai/config";
import { saveAi, saveDefaults, saveForm, saveProfile } from "@/lib/business-settings";
import { ensureQuickMessages } from "@/lib/ai/quick";
import { resolveFeedback } from "@/lib/feedback";
import { TEXT_FIELDS } from "@/lib/form";
import { tickIfIdle } from "@/lib/jobs/opportunistic";
import { discardBatch, markPaid, startBatch } from "@/lib/requests";
import { withTenant } from "@/lib/db/tenant";
import { OWNER_MAX_DELAY_SECONDS, delaySecondsOf, describeDelay, saveSettings, setSending } from "@/lib/settings";

// The business always comes from the signed-in person's membership, never from the form, so no field can point these at
// another business. Staff may add customers and mark them paid; everything else needs an owner.

const text = (form: FormData, name: string) => String(form.get(name) ?? "");
const fail = (error: unknown): ActionState => ({ error: error instanceof Error ? error.message : "Something went wrong." });
const refreshCustomers = () => {
  revalidatePath("/app");
  revalidatePath("/app/requests");
  revalidatePath("/app/add");
  revalidatePath("/app/import");
};

export async function quickAddAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireTenantUser();
  try {
    const chosen = text(form, "service");
    const service = chosen === "__custom" ? text(form, "otherService") : chosen;
    const paid = text(form, "payment") !== "pending";
    const result = await quickAdd(user.db, user.tenantId, { name: text(form, "name"), phone: text(form, "phone"), country: text(form, "country") || undefined, service: service || undefined, paid });
    if (!result.ok) return { error: result.error };
    refreshCustomers();
    switch (result.result.outcome) {
      case "accepted":
        if (result.result.status === "pending") return { message: "Added as waiting for payment. Mark them paid when they pay, and the message goes out." };
        after(() => tickIfIdle(user.db));
        return { message: result.result.held ? "Saved. It is held until sending is turned on in Settings." : "Added. The message goes out after the usual wait." };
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

export async function markPaidAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireTenantUser();
  try {
    const result = await markPaid(user.db, user.tenantId, text(form, "requestId"), `user:${user.userId}`);
    refreshCustomers();
    revalidatePath(`/app/requests/${text(form, "requestId")}`);
    if (!result.ok) return { error: result.reason };
    after(() => tickIfIdle(user.db));
    return { message: result.status === "held" ? "Marked paid. It is held until sending is on." : `Marked paid. The message goes out in ${describeDelay(result.delaySeconds)}.` };
  } catch (error) {
    return fail(error);
  }
}

export async function startBatchAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireTenantUser({ owner: true });
  try {
    const result = await startBatch(user.db, user.tenantId, { batchId: text(form, "batchId") || undefined, gapSeconds: Number(text(form, "gap")) }, `user:${user.userId}`);
    refreshCustomers();
    if (!result.ok) return { error: result.reason };
    after(() => tickIfIdle(user.db));
    if (!result.count) return { message: "Nothing was waiting to be sent." };
    return { message: `Sending started: ${result.count} message${result.count === 1 ? "" : "s"}, one every ${describeDelay(result.gapSeconds)}.` };
  } catch (error) {
    return fail(error);
  }
}

export async function discardBatchAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireTenantUser({ owner: true });
  try {
    const count = await discardBatch(user.db, user.tenantId, text(form, "batchId"), `user:${user.userId}`);
    refreshCustomers();
    return { message: `${count} waiting customer${count === 1 ? "" : "s"} removed from the list.` };
  } catch (error) {
    return fail(error);
  }
}

export async function resolveAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireTenantUser({ owner: true });
  try {
    const notify = text(form, "notify") === "1";
    const result = await resolveFeedback(user.db, user.tenantId, text(form, "escalationId"), `user:${user.userId}`, { notify });
    revalidatePath("/app");
    revalidatePath("/app/feedback");
    revalidatePath("/app/requests");
    if (!result.ok) return { error: result.reason };
    if (result.followUp === "scheduled") {
      after(() => tickIfIdle(user.db));
      return { message: "Marked resolved. The follow-up message is on its way." };
    }
    return { message: "Marked resolved." };
  } catch (error) {
    return fail(error);
  }
}

export async function saveOwnSettingsAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireTenantUser({ owner: true });
  try {
    const result = await saveSettings(user.db, user.tenantId, { placeId: text(form, "placeId"), ownerPhone: text(form, "ownerPhone"), defaultCountry: text(form, "country"), delaySeconds: delaySecondsOf(form) }, `user:${user.userId}`, { maxDelaySeconds: OWNER_MAX_DELAY_SECONDS });
    revalidatePath("/app");
    revalidatePath("/app/settings", "layout");
    return result.ok ? { message: "Settings saved." } : { error: result.error };
  } catch (error) {
    return fail(error);
  }
}

export async function saveOwnDefaultsAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireTenantUser({ owner: true });
  try {
    const result = await saveDefaults(user.db, user.tenantId, { customerName: text(form, "customerName"), serviceLabel: text(form, "serviceLabel") }, `user:${user.userId}`);
    revalidatePath("/app/settings", "layout");
    return result.ok ? { message: "Saved." } : { error: result.error };
  } catch (error) {
    return fail(error);
  }
}

export async function saveOwnAiAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireTenantUser({ owner: true });
  try {
    const result = await saveAi(user.db, user.tenantId, { enabled: form.get("enabled") === "on", provider: text(form, "provider"), key: text(form, "key"), removeKey: form.get("removeKey") === "on", model: text(form, "model"), fallbackModel: text(form, "fallbackModel") }, `user:${user.userId}`);
    revalidatePath("/app/settings", "layout");
    return result.ok ? { message: "AI settings saved." } : { error: result.error };
  } catch (error) {
    return fail(error);
  }
}

export async function testOwnAiAction(): Promise<ActionState> {
  const user = await requireTenantUser({ owner: true });
  try {
    const config = await withTenant(user.db, user.tenantId, (tx) => loadAiConfig(tx, user.tenantId, `user:${user.userId}`));
    const result = await testAi(config);
    return result.ok ? { message: result.message } : { error: result.error };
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
    revalidatePath("/app/settings", "layout");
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

export async function saveOwnProfileAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireTenantUser({ owner: true });
  try {
    const result = await saveProfile(user.db, user.tenantId, { businessType: text(form, "businessType"), services: form.getAll("services").map(String) }, `user:${user.userId}`);
    revalidatePath("/app/settings", "layout");
    revalidatePath("/app/add");
    return result.ok ? { message: "Saved." } : { error: result.error };
  } catch (error) {
    return fail(error);
  }
}

export async function saveOwnFormAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireTenantUser({ owner: true });
  try {
    const raw: Record<string, unknown> = Object.fromEntries(TEXT_FIELDS.map((field) => [field, text(form, field)]));
    raw.quickMessages = form.getAll("quickMessages").map(String);
    raw.showGoogle = form.get("showGoogle") === "on";
    raw.accent = text(form, "accent");
    raw.autoReply = form.get("autoReply") === "on";
    const result = await saveForm(user.db, user.tenantId, raw, `user:${user.userId}`);
    revalidatePath("/app/settings", "layout");
    return result.ok ? { message: "Your form is saved. Customers see it from now on." } : { error: result.error };
  } catch (error) {
    return fail(error);
  }
}

export async function suggestQuickAction(): Promise<{ messages: string[] } | { error: string }> {
  const user = await requireTenantUser({ owner: true });
  try {
    const messages = await ensureQuickMessages(user.db, user.tenantId, { force: true });
    if (!messages) return { error: "The AI did not answer. Check the AI settings, or write your own." };
    revalidatePath("/app/settings", "layout");
    return { messages };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Something went wrong." };
  }
}
