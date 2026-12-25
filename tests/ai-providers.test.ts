import { describe, expect, it, vi } from "vitest";
import { createAnalyzer } from "@/lib/ai/analyzer";
import { KEY_PATTERN, MODEL_PATTERN, PROVIDERS, findProvider } from "@/lib/ai/providers";

const input = { customerName: "Asha", service: "Haircut", note: "Waited an hour. Call me on +91 98765 43210" };
const answer = JSON.stringify({ summary: "Long wait.", urgency: "medium", suggested_reply: "Sorry about the wait." });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

type Seen = { url: string; headers: Record<string, string>; body: Record<string, unknown> };
function capture(reply: () => Response) {
  const seen: Seen[] = [];
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    seen.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    return reply();
  });
  return { seen, fetchImpl: fetchImpl as unknown as typeof fetch };
}

describe("AI services", () => {
  it("lists a fixed set of services, each with its own address (no custom URLs)", () => {
    expect(PROVIDERS.map((p) => p.id)).toEqual(expect.arrayContaining(["gemini", "anthropic", "openai", "xai", "groq", "perplexity", "mistral", "deepseek", "openrouter"]));
    for (const p of PROVIDERS) expect(p.url).toMatch(/^https:\/\//);
    expect(findProvider("anthropic")?.label).toBeTruthy();
    expect(findProvider("http://evil.example")).toBeUndefined();
    expect(findProvider(null)).toBeUndefined();
  });

  it("checks keys and model names", () => {
    expect(KEY_PATTERN.test("sk-ant-api03-abcdefghijklmnop")).toBe(true);
    expect(KEY_PATTERN.test("short")).toBe(false);
    expect(KEY_PATTERN.test("has a space in it 0123456789")).toBe(false);
    expect(MODEL_PATTERN.test("claude-haiku-5-5")).toBe(true);
    expect(MODEL_PATTERN.test("openai/gpt-4o-mini")).toBe(true);
    expect(MODEL_PATTERN.test("bad model; drop")).toBe(false);
  });

  it("Claude: sends x-api-key and the version header, and reads the content text", async () => {
    const { seen, fetchImpl } = capture(() => json({ content: [{ type: "text", text: answer }] }));
    const a = await createAnalyzer({ provider: "anthropic", apiKey: "sk-ant-api03-abcdefghijklmnop", fetchImpl }).analyze(input);
    expect(a).toMatchObject({ source: "ai", provider: "anthropic", urgency: "medium" });
    expect(seen[0].url).toBe(findProvider("anthropic")!.url);
    expect(seen[0].headers["x-api-key"]).toBe("sk-ant-api03-abcdefghijklmnop");
    expect(seen[0].headers["anthropic-version"]).toBeTruthy();
    expect(seen[0].body).toMatchObject({ max_tokens: expect.any(Number), system: expect.any(String) });
    expect(JSON.stringify(seen[0].body)).not.toContain("98765");
  });

  it("ChatGPT: bearer key, max_completion_tokens and no custom temperature", async () => {
    const { seen, fetchImpl } = capture(() => json({ choices: [{ message: { content: answer } }] }));
    const a = await createAnalyzer({ provider: "openai", apiKey: "sk-proj-abcdefghijklmnop", fetchImpl }).analyze(input);
    expect(a).toMatchObject({ source: "ai", provider: "openai" });
    expect(seen[0].headers.authorization).toBe("Bearer sk-proj-abcdefghijklmnop");
    expect(seen[0].body.max_completion_tokens).toBeDefined();
    expect(seen[0].body.temperature).toBeUndefined();
    expect(seen[0].body.max_tokens).toBeUndefined();
  });

  it("Grok, Groq, Perplexity, Mistral, DeepSeek and OpenRouter use the shared chat format", async () => {
    for (const id of ["xai", "groq", "perplexity", "mistral", "deepseek", "openrouter"] as const) {
      const { seen, fetchImpl } = capture(() => json({ choices: [{ message: { content: answer } }] }));
      const a = await createAnalyzer({ provider: id, apiKey: "key-abcdefghijklmnopqrst", fetchImpl }).analyze(input);
      expect(a).toMatchObject({ source: "ai", provider: id });
      expect(seen[0].url).toBe(findProvider(id)!.url);
      expect(seen[0].body.max_tokens).toBeDefined();
      expect(seen[0].body.model).toBe(findProvider(id)!.defaultModel);
    }
  });

  it("uses the model the business chose, then falls back to the plain summary when every call fails", async () => {
    const { seen, fetchImpl } = capture(() => new Response("busy", { status: 503 }));
    const a = await createAnalyzer({ provider: "groq", apiKey: "key-abcdefghijklmnopqrst", model: "my-model", fallbackModel: "my-backup", fetchImpl }).analyze(input);
    expect(a.source).toBe("rule-based");
    expect(a.fallbackReason).toContain("503");
    expect(seen.map((s) => s.body.model)).toEqual(["my-model", "my-backup"]);
  });

  it("with no key, never calls out", async () => {
    const { seen, fetchImpl } = capture(() => json({}));
    const a = await createAnalyzer({ provider: "anthropic", fetchImpl }).analyze(input);
    expect(a.source).toBe("rule-based");
    expect(seen).toHaveLength(0);
  });
});
