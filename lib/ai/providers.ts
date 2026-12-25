/**
 * The AI services a business (or the platform) can summarise private feedback with. Each one is a fixed, known address, so
 * nobody can point the server at an arbitrary URL. Most services speak the same "chat completions" format; Gemini and
 * Claude have their own.
 *
 * The default model names are only suggestions and change over time: the model box on every settings screen can hold any
 * model the service offers, and a blank box means "use this default". Check the service's own documentation for current names.
 */

export type ProviderId = "gemini" | "anthropic" | "openai" | "xai" | "groq" | "perplexity" | "mistral" | "deepseek" | "openrouter";
export type ProviderStyle = "gemini" | "anthropic" | "chat";

export interface Provider {
  id: ProviderId;
  label: string;
  style: ProviderStyle;
  /** The full address of the chat or generate endpoint. Gemini's has the model added to it. */
  url: string;
  defaultModel: string;
  defaultFallbackModel?: string;
  /** Whether the service accepts a JSON-only answer request. The others rely on the prompt and a tolerant reader. */
  jsonMode?: boolean;
}

export const PROVIDERS: readonly Provider[] = [
  { id: "gemini", label: "Google Gemini", style: "gemini", url: "https://generativelanguage.googleapis.com/v1beta/models", defaultModel: "gemini-3.1-flash-lite", defaultFallbackModel: "gemini-flash-lite-latest" },
  { id: "anthropic", label: "Claude (Anthropic)", style: "anthropic", url: "https://api.anthropic.com/v1/messages", defaultModel: "claude-haiku-5-5" },
  { id: "openai", label: "OpenAI (ChatGPT)", style: "chat", url: "https://api.openai.com/v1/chat/completions", defaultModel: "gpt-4o-mini", jsonMode: true },
  { id: "xai", label: "Grok (xAI)", style: "chat", url: "https://api.x.ai/v1/chat/completions", defaultModel: "grok-3-mini" },
  { id: "groq", label: "Groq", style: "chat", url: "https://api.groq.com/openai/v1/chat/completions", defaultModel: "llama-3.3-70b-versatile" },
  { id: "perplexity", label: "Perplexity", style: "chat", url: "https://api.perplexity.ai/chat/completions", defaultModel: "sonar" },
  { id: "mistral", label: "Mistral", style: "chat", url: "https://api.mistral.ai/v1/chat/completions", defaultModel: "mistral-small-latest" },
  { id: "deepseek", label: "DeepSeek", style: "chat", url: "https://api.deepseek.com/chat/completions", defaultModel: "deepseek-chat" },
  { id: "openrouter", label: "OpenRouter (any model)", style: "chat", url: "https://openrouter.ai/api/v1/chat/completions", defaultModel: "openai/gpt-4o-mini" },
];

export const DEFAULT_PROVIDER: ProviderId = "gemini";

const BY_ID = new Map(PROVIDERS.map((p) => [p.id, p]));

export const findProvider = (id: unknown): Provider | undefined => (typeof id === "string" ? BY_ID.get(id as ProviderId) : undefined);
export const providerLabel = (id: unknown): string => findProvider(id)?.label ?? "AI service";

/** A model name as the services write them, for example gemini-3.1-flash-lite, claude-haiku-5-5 or openai/gpt-4o-mini. */
export const MODEL_PATTERN = /^[A-Za-z0-9._:/-]{1,100}$/;
/** An API key: printable characters with no spaces. The services' own formats differ, so only the shape is checked. */
export const KEY_PATTERN = /^[\x21-\x7e]{16,400}$/;
