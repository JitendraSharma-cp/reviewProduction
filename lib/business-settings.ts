import { eq } from "drizzle-orm";
import { z } from "zod";
import { AI_KEY_FIELD } from "@/lib/ai/config";
import { DEFAULT_PROVIDER, KEY_PATTERN, MODEL_PATTERN, findProvider } from "@/lib/ai/providers";
import { audit } from "@/lib/audit";
import { CURRENT_KEY_VERSION, encryptSecret } from "@/lib/crypto/secrets";
import { tenantSettings } from "@/lib/db/schema";
import { withTenant, type Db } from "@/lib/db/tenant";
import { cleanFormConfig, cleanList, businessTypeOf, SERVICE_COUNT, SERVICE_LIMIT } from "@/lib/form";
import { cleanText } from "@/lib/intake/fields";

/**
 * The per-business settings that are not about sending itself: what kind of business it is and what it sells, what its
 * private feedback form says, what to say when a sender leaves details out, and the business's AI settings. Shared by the
 * owner's Settings pages and the super admin's business page. The owner gets fewer
 * controls: model names are for the super admin.
 * Both write an audit line; the AI key is never written to it.
 */

export type SaveResult = { ok: true } | { ok: false; error: string };

const defaultsInput = z.object({
  customerName: z.string().max(200).default(""),
  serviceLabel: z.string().max(400).default(""),
});

export async function saveDefaults(db: Db, tenantId: string, raw: unknown, actor: string): Promise<SaveResult> {
  const parsed = defaultsInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Please check the name and service label." };
  const v = parsed.data;
  const customerName = cleanText(v.customerName, 40) || "there";
  const serviceLabel = cleanText(v.serviceLabel, 80) || null;

  await withTenant(db, tenantId, async (tx) => {
    await tx.update(tenantSettings).set({ defaultCustomerName: customerName, defaultServiceLabel: serviceLabel, updatedAt: new Date() }).where(eq(tenantSettings.tenantId, tenantId));
    await audit(tx, tenantId, actor, "defaults.updated", "tenant_settings", tenantId, { customerName, serviceLabel });
  });
  return { ok: true };
}

const aiInput = z.object({
  enabled: z.boolean(),
  provider: z.string().max(30).default(DEFAULT_PROVIDER),
  key: z.string().trim().max(400).default(""),
  removeKey: z.boolean().default(false),
  model: z.string().trim().max(100).default(""),
  fallbackModel: z.string().trim().max(100).default(""),
});

/**
 * Saves a business's AI settings: on or off, and optionally an AI service of its own (any in providers.ts) with its key and
 * model names. A blank key keeps the saved one; "remove" clears it, after which the business uses the platform's service
 * again. The key is encrypted before it reaches the database and is never read back to a screen.
 */
export async function saveAi(db: Db, tenantId: string, raw: unknown, actor: string): Promise<SaveResult> {
  const parsed = aiInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Please check the AI settings." };
  const v = parsed.data;
  if (!findProvider(v.provider)) return { ok: false, error: "Choose one of the listed AI services." };
  if (v.key && !KEY_PATTERN.test(v.key)) return { ok: false, error: "That does not look like an API key. It is one unbroken string with no spaces." };
  for (const name of [v.model, v.fallbackModel]) if (name && !MODEL_PATTERN.test(name)) return { ok: false, error: "A model name uses letters, digits, dots, dashes, colons and slashes, for example gemini-3.1-flash-lite." };

  const changes: Partial<typeof tenantSettings.$inferInsert> = { aiEnabled: v.enabled, updatedAt: new Date() };
  if (v.removeKey) {
    changes.aiKeyEnc = null;
    changes.aiProvider = null;
    changes.aiModel = null;
    changes.aiFallbackModel = null;
  } else {
    if (v.key) {
      changes.aiKeyEnc = encryptSecret(v.key, tenantId, AI_KEY_FIELD);
      changes.aiKeyVersion = CURRENT_KEY_VERSION;
    }
    // The service and models describe the business's own key, so they are only kept when it has one.
    changes.aiProvider = v.provider;
    changes.aiModel = v.model || null;
    changes.aiFallbackModel = v.fallbackModel || null;
  }
  await withTenant(db, tenantId, async (tx) => {
    if (!v.removeKey && !v.key) {
      const [row] = await tx.select({ enc: tenantSettings.aiKeyEnc }).from(tenantSettings).where(eq(tenantSettings.tenantId, tenantId));
      if (!row?.enc) {
        // No key of its own: nothing but the on/off switch is stored, so the business keeps using the platform's service.
        delete changes.aiProvider;
        delete changes.aiModel;
        delete changes.aiFallbackModel;
      }
    }
    await tx.update(tenantSettings).set(changes).where(eq(tenantSettings.tenantId, tenantId));
    await audit(tx, tenantId, actor, "ai.updated", "tenant_settings", tenantId, {
      enabled: v.enabled,
      keyChanged: Boolean(v.key) && !v.removeKey,
      keyRemoved: v.removeKey,
      provider: v.removeKey ? null : v.provider,
      model: v.removeKey ? null : v.model || null,
    });
  });
  return { ok: true };
}

const profileInput = z.object({ businessType: z.string().max(30).default("other"), services: z.array(z.string().max(200)).max(200).default([]) });

/** The kind of business and its list of services (the dropdown when adding a customer by hand). */
export async function saveProfile(db: Db, tenantId: string, raw: unknown, actor: string): Promise<SaveResult> {
  const parsed = profileInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Please check the business type and the services." };
  const businessType = businessTypeOf(parsed.data.businessType);
  const services = cleanList(parsed.data.services, SERVICE_COUNT, SERVICE_LIMIT);
  await withTenant(db, tenantId, async (tx) => {
    const [row] = await tx.select({ type: tenantSettings.businessType }).from(tenantSettings).where(eq(tenantSettings.tenantId, tenantId));
    // The AI's quick messages were written for the old kind of business.
    const changed = row && row.type !== businessType ? { aiQuick: null } : {};
    await tx.update(tenantSettings).set({ businessType, services, ...changed, updatedAt: new Date() }).where(eq(tenantSettings.tenantId, tenantId));
    await audit(tx, tenantId, actor, "profile.updated", "tenant_settings", tenantId, { businessType, services: services.length });
  });
  return { ok: true };
}

/** What the private feedback page says and looks like, and whether a customer gets an automatic apology. */
export async function saveForm(db: Db, tenantId: string, raw: Record<string, unknown>, actor: string): Promise<SaveResult> {
  const formConfig = cleanFormConfig(raw);
  const autoReply = raw.autoReply !== false;
  await withTenant(db, tenantId, async (tx) => {
    await tx.update(tenantSettings).set({ formConfig, autoReply, updatedAt: new Date() }).where(eq(tenantSettings.tenantId, tenantId));
    await audit(tx, tenantId, actor, "form.updated", "tenant_settings", tenantId, { changed: Object.keys(formConfig), autoReply });
  });
  return { ok: true };
}
