import { eq } from "drizzle-orm";
import { decryptSecret } from "@/lib/crypto/secrets";
import { secretAccessLog, tenantSettings } from "@/lib/db/schema";
import { withTenant, type Db, type TenantTx } from "@/lib/db/tenant";
import { log } from "@/lib/log";
import { ruleBasedAnalysis, type Analysis, type Analyzer } from "./analysis";
import { createAnalyzer } from "./analyzer";
import { loadPlatformAi, loadPlatformAiStatus, type PlatformAiStatus } from "./platform";
import { findProvider, type ProviderId } from "./providers";

/**
 * Which AI service a business summarises its private feedback with. The same screens set this for the platform and for
 * every business, and the answer comes from the first of these that applies:
 *
 *   - off:       the plain rule-based summary, always;
 *   - own:       the business's own service, key and models (any of the services in providers.ts);
 *   - platform:  the service the super admin set up for everyone (or a GEMINI_API_KEY in the environment);
 *   - none:      nothing is set anywhere, so the rule-based summary is used. Feedback is never lost and the owner is still alerted.
 *
 * A business's own key is encrypted with that business's key and the field name, and each time it is decrypted the read is
 * written to secret_access_log.
 */

export const AI_KEY_FIELD = "ai_api_key";

export type AiVia = "own" | "platform" | "none" | "off";

export interface AiConfig {
  enabled: boolean;
  provider?: ProviderId;
  apiKey?: string;
  model?: string;
  fallbackModel?: string;
  via: AiVia;
}

/** What a settings screen may show: never the key itself. */
export interface AiStatus {
  enabled: boolean;
  hasOwnKey: boolean;
  provider: ProviderId | null;
  model: string | null;
  fallbackModel: string | null;
  platform: PlatformAiStatus;
  via: AiVia;
}

/** Reads the settings and decrypts the key that applies. Never throws: a key that cannot be read falls back to the platform's. */
export async function loadAiConfig(tx: TenantTx, tenantId: string, actor: string): Promise<AiConfig> {
  const [row] = await tx
    .select({ enabled: tenantSettings.aiEnabled, provider: tenantSettings.aiProvider, enc: tenantSettings.aiKeyEnc, model: tenantSettings.aiModel, fallbackModel: tenantSettings.aiFallbackModel })
    .from(tenantSettings)
    .where(eq(tenantSettings.tenantId, tenantId));
  if (row && !row.enabled) return { enabled: false, via: "off" };

  if (row?.enc && findProvider(row.provider)) {
    try {
      const apiKey = decryptSecret(row.enc, tenantId, AI_KEY_FIELD);
      await tx.insert(secretAccessLog).values({ tenantId, field: AI_KEY_FIELD, actor });
      return { enabled: true, provider: row.provider as ProviderId, apiKey, model: row.model ?? undefined, fallbackModel: row.fallbackModel ?? undefined, via: "own" };
    } catch (error) {
      log("warn", "the business's own AI key could not be read; using the platform's", { tenantId, why: error instanceof Error ? error.message : "unknown" });
    }
  }

  const platform = await loadPlatformAi(tx);
  if (!platform) return { enabled: true, via: "none" };
  return { enabled: true, provider: platform.provider, apiKey: platform.apiKey, model: platform.model, fallbackModel: platform.fallbackModel, via: "platform" };
}

export async function loadAiStatus(db: Db, tenantId: string): Promise<AiStatus> {
  const platform = await loadPlatformAiStatus(db);
  return withTenant(db, tenantId, async (tx) => {
    const [row] = await tx
      .select({ enabled: tenantSettings.aiEnabled, provider: tenantSettings.aiProvider, hasKey: tenantSettings.aiKeyEnc, model: tenantSettings.aiModel, fallbackModel: tenantSettings.aiFallbackModel })
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, tenantId));
    const enabled = row?.enabled ?? true;
    const hasOwnKey = Boolean(row?.hasKey) && Boolean(findProvider(row?.provider));
    const via: AiVia = !enabled ? "off" : hasOwnKey ? "own" : platform.configured ? "platform" : "none";
    return { enabled, hasOwnKey, provider: findProvider(row?.provider) ? (row!.provider as ProviderId) : null, model: row?.model ?? null, fallbackModel: row?.fallbackModel ?? null, platform, via };
  });
}

export type AnalyzerFactory = (config: AiConfig) => Analyzer;

/** The analyzer for one business: its own service or the platform's, or the rule-based one when AI is off for it. */
export const analyzerFromConfig: AnalyzerFactory = (config) => {
  if (!config.enabled) return { analyze: async (input) => ruleBasedAnalysis(input, "AI summaries are switched off for this business, so the rule-based summary was used.") };
  return createAnalyzer({ provider: config.provider, apiKey: config.apiKey, model: config.model, fallbackModel: config.fallbackModel });
};

export type AiTestResult = { ok: true; message: string } | { ok: false; error: string };

const SAMPLE = { customerName: "Asha", nameGiven: true, service: "your visit", note: "We waited about 40 minutes for our table and nobody told us why." };

/** Sends one made-up note through the settings that apply, so a wrong key or model shows up here and not on a real complaint. */
export async function testAi(config: AiConfig): Promise<AiTestResult> {
  if (!config.enabled) return { ok: false, error: "AI summaries are switched off." };
  if (!config.apiKey) return { ok: false, error: "No AI service is set up yet, so the plain summary would be used." };
  const analysis: Analysis = await analyzerFromConfig(config).analyze(SAMPLE);
  if (analysis.source !== "ai") return { ok: false, error: analysis.fallbackReason ?? "The AI did not answer." };
  return { ok: true, message: `${analysis.provider ?? "The service"} answered with ${analysis.model}. Summary: "${analysis.summary}"` };
}
