import { describe, expect, it, vi } from "vitest";
import { createMetaClient, templateParam, type TemplateMessage } from "@/lib/whatsapp/client";

// The Meta client against a fake fetch: no real message is ever sent from these tests.

const message: TemplateMessage = {
  phoneNumberId: "1234567890",
  token: "secret-token",
  to: "919876543210",
  template: "review_request",
  bodyParams: ["Asha", "Hair colour"],
  buttonParams: ["tok123", "tok123"],
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const client = (fetchImpl: typeof fetch) => createMetaClient({ version: "v25.0", fetchImpl, timeoutMs: 500 });

describe("sending a template", () => {
  it("posts the right request and returns Meta's message id", async () => {
    const fetchImpl = vi.fn(async () => json(200, { messages: [{ id: "wamid.ABC" }] }));
    const result = await client(fetchImpl as never).sendTemplate(message);
    expect(result).toEqual({ kind: "sent", messageId: "wamid.ABC" });

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://graph.facebook.com/v25.0/1234567890/messages");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer secret-token");
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ messaging_product: "whatsapp", to: "919876543210", type: "template", template: { name: "review_request", language: { code: "en_US" } } });
    expect(body.template.components).toEqual([
      { type: "body", parameters: [{ type: "text", text: "Asha" }, { type: "text", text: "Hair colour" }] },
      { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "tok123" }] },
      { type: "button", sub_type: "url", index: "1", parameters: [{ type: "text", text: "tok123" }] },
    ]);
  });

  it("never puts the token in the URL or the body", async () => {
    const fetchImpl = vi.fn(async () => json(200, { messages: [{ id: "x" }] }));
    await client(fetchImpl as never).sendTemplate(message);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).not.toContain("secret-token");
    expect(init.body as string).not.toContain("secret-token");
  });

  it("treats errors that will not fix themselves as final", async () => {
    for (const code of [131026, 131030, 190, 100, 132000]) {
      const result = await client((async () => json(400, { error: { code, type: "OAuthException", message: "to 919876543210 failed" } })) as never).sendTemplate(message);
      expect(result, String(code)).toMatchObject({ kind: "rejected", code, retryable: false });
    }
  });

  it("treats throttling and Meta-side trouble as worth retrying", async () => {
    for (const [status, code] of [[429, 130429], [400, 131056], [400, 80007], [500, undefined], [503, undefined]] as const) {
      const result = await client((async () => json(status, code ? { error: { code } } : {})) as never).sendTemplate(message);
      expect(result, `${status}/${code}`).toMatchObject({ kind: "rejected", retryable: true });
    }
  });

  it("keeps Meta's free-text (which can hold the number) out of what it reports", async () => {
    const result = await client((async () => json(400, { error: { code: 131026, message: "Message to 919876543210 undeliverable" } })) as never).sendTemplate(message);
    expect(JSON.stringify(result)).not.toContain("919876543210");
  });

  it("says unknown, not failed, when the request may have gone through", async () => {
    const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
    expect(await client((async () => Promise.reject(timeout)) as never).sendTemplate(message)).toMatchObject({ kind: "unknown" });
    expect(await client((async () => Promise.reject(new TypeError("fetch failed"))) as never).sendTemplate(message)).toMatchObject({ kind: "unknown" });
    expect(await client((async () => json(200, {})) as never).sendTemplate(message)).toMatchObject({ kind: "unknown" });
  });

  it("says rejected and retryable when the request never left", async () => {
    const dns = Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
    expect(await client((async () => Promise.reject(dns)) as never).sendTemplate(message)).toMatchObject({ kind: "rejected", retryable: true });
  });

  it("tries the other English language codes when the template is not found under en_US", async () => {
    const seen: string[] = [];
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      const language = JSON.parse(init.body as string).template.language.code as string;
      seen.push(language);
      return language === "en_GB" ? json(200, { messages: [{ id: "wamid.GB" }] }) : json(404, { error: { code: 132001 } });
    });
    expect(await client(fetchImpl as never).sendTemplate(message)).toEqual({ kind: "sent", messageId: "wamid.GB" });
    expect(seen).toEqual(["en_US", "en", "en_GB"]);
  });

  it("gives a clear final answer when no language has the template", async () => {
    const result = await client((async () => json(404, { error: { code: 132001 } })) as never).sendTemplate(message);
    expect(result).toMatchObject({ kind: "rejected", code: 132001, retryable: false });
  });

  it("does not try other languages for other errors", async () => {
    const fetchImpl = vi.fn(async () => json(400, { error: { code: 131026 } }));
    await client(fetchImpl as never).sendTemplate(message);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("template parameters", () => {
  it("flattens newlines and tabs, never sends an empty value, and caps the length", () => {
    expect(templateParam("a\nb\t\tc   d")).toBe("a b c d");
    expect(templateParam("   ")).toBe("-");
    expect(templateParam("x".repeat(500)).length).toBeLessThanOrEqual(200);
    expect(templateParam("y".repeat(300), 100).length).toBeLessThanOrEqual(100);
  });
});
