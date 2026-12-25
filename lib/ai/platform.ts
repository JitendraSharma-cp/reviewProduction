import { eq } from "drizzle-orm";
import { z } from "zod";
import { CURRENT_KEY_VERSION, decryptSecret, encryptSecret } from "@/lib/crypto/secrets";
import { loadOnly } from "@/lib/env";
import { systemState } from "@/lib/db/schema";
import type { Db, TenantTx } from "@/lib/db/tenant";
import { log } from "@/lib/log";
import { DEFAULT_PROVIDER, KEY_PATTERN, MODEL_PATTERN, findProvider, providerLabel, type ProviderId } from "./providers";

/**
 * The AI service the platform itself provides: what a business uses when it has not set up one of its own. The super admin
 * sets it on the AI page. It is one row in system_state ("ai"): the provider, the model names and the API key, encrypted
 * with the master key like every other secret. With nothing saved there, a GEMINI_API_KEY in the environment still works as
 * a last resort, so a server set up the old way keeps summarising.
 */

const STATE_KEY = "ai";
/** The "tenant" the platform key is bound to when it is encrypted. Not a real business id. */
const SCOPE = "platform";
export const PLATFORM_KEY_FIELD = "ai_api_key";

export interface PlatformAi {
  provider: ProviderId;
  apiKey: string;
  model?: string;
  fallbackModel?: string;
  source: "dashboard" | "environment";
}

/** What a screen may show: never the key. */
export interface PlatformAiStatus {
  configured: boolean;
  provider: ProviderId | null;
  model: string | null;
  fallbackModel: string | null;
  source: "dashboard" | "environment" | null;
}

const stored = z.object({
  provider: z.string(),
  model: z.string().nullish(),
  fallbackModel: z.string().nullish(),
  keyEnc: z.string().nullish(),
});

async function readStored(tx: Db | TenantTx) {
  const [row] = await tx.select({ value: systemState.value }).from(systemState).where(eq(systemState.key, STATE_KEY));
  const parsed = stored.safeParse(row?.value);
  return parsed.success ? parsed.data : null;
}

/** The platform's AI service, decrypted, or null when none is set. Never throws: an unreadable key counts as not set. */
export async function loadPlatformAi(tx: Db | TenantTx): Promise<PlatformAi | null> {
  const row = await readStored(tx);
  if (row?.keyEnc && findProvider(row.provider)) {
    try {
      return { provider: row.provider as ProviderId, apiKey: decryptSecret(row.keyEnc, SCOPE, PLATFORM_KEY_FIELD), model: row.model ?? undefined, fallbackModel: row.fallbackModel ?? undefined, source: "dashboard" };
    } catch (error) {
      log("warn", "the platform AI key could not be read", { why: error instanceof Error ? error.message : "unknown" });
    }
  }
  const env = loadOnly(["GEMINI_API_KEY", "GEMINI_MODEL", "GEMINI_FALLBACK_MODEL"]);
  if (env.GEMINI_API_KEY) return { provider: "gemini", apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL, fallbackModel: env.GEMINI_FALLBACK_MODEL, source: "environment" };
  return null;
}

export async function loadPlatformAiStatus(db: Db): Promise<PlatformAiStatus> {
  const row = await readStored(db);
  if (row?.keyEnc && findProvider(row.provider)) return { configured: true, provider: row.provider as ProviderId, model: row.model ?? null, fallbackModel: row.fallbackModel ?? null, source: "dashboard" };
  const env = loadOnly(["GEMINI_API_KEY", "GEMINI_MODEL", "GEMINI_FALLBACK_MODEL"]);
  if (env.GEMINI_API_KEY) return { configured: true, provider: "gemini", model: env.GEMINI_MODEL, fallbackModel: env.GEMINI_FALLBACK_MODEL, source: "environment" };
  return { configured: false, provider: null, model: null, fallbackModel: null, source: null };
}

const input = z.object({
  provider: z.string().default(DEFAULT_PROVIDER),
  key: z.string().trim().max(400).default(""),
  removeKey: z.boolean().default(false),
  model: z.string().trim().max(100).default(""),
  fallbackModel: z.string().trim().max(100).default(""),
});

export type PlatformSaveResult = { ok: true } | { ok: false; error: string };

/** Saves the platform's AI service. A blank key keeps the saved one. Needs the super admin connection. */
export async function savePlatformAi(db: Db, raw: unknown, actor: string): Promise<PlatformSaveResult> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Please check the AI settings." };
  const v = parsed.data;
  if (!findProvider(v.provider)) return { ok: false, error: "Choose one of the listed AI services." };
  if (v.key && !KEY_PATTERN.test(v.key)) return { ok: false, error: "That does not look like an API key. It is one unbroken string with no spaces." };
  for (const name of [v.model, v.fallbackModel]) if (name && !MODEL_PATTERN.test(name)) return { ok: false, error: "A model name uses letters, digits, dots, dashes, colons and slashes." };

  const current = await readStored(db);
  const keyEnc = v.removeKey ? null : v.key ? encryptSecret(v.key, SCOPE, PLATFORM_KEY_FIELD) : current?.keyEnc ?? null;
  if (!keyEnc && !v.removeKey) return { ok: false, error: "Enter an API key to set up the platform's AI service." };
  const value = v.removeKey ? { provider: v.provider, model: null, fallbackModel: null, keyEnc: null } : { provider: v.provider, model: v.model || null, fallbackModel: v.fallbackModel || null, keyEnc, keyVersion: CURRENT_KEY_VERSION };
  await db.insert(systemState).values({ key: STATE_KEY, value }).onConflictDoUpdate({ target: systemState.key, set: { value, updatedAt: new Date() } });
  log("info", "platform AI settings changed", { actor, provider: v.provider, model: v.model || null, keyChanged: Boolean(v.key), keyRemoved: v.removeKey });
  return { ok: true };
}

export const platformLabel = (status: PlatformAiStatus): string => (status.configured ? `${providerLabel(status.provider)}${status.model ? `, ${status.model}` : ""}` : "none set");
