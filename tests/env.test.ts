import { describe, expect, it } from "vitest";
import { withStrictSsl } from "@/lib/db/client";
import { loadEnv } from "@/lib/env";

const direct = "postgresql://owner:secret@ep-x.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require";

describe("loadEnv", () => {
  it("accepts a valid environment", () => {
    expect(loadEnv({ DATABASE_URL_DIRECT: direct }).DATABASE_URL_DIRECT).toBe(direct);
  });

  it("names the variable that is missing", () => {
    expect(() => loadEnv({})).toThrow(/DATABASE_URL_DIRECT/);
  });

  it("rejects a value that is not a postgres URL", () => {
    expect(() => loadEnv({ DATABASE_URL_DIRECT: "https://example.com" })).toThrow(/postgresql/);
  });

  it("never puts a secret in the error", () => {
    expect(() => loadEnv({ DATABASE_URL_DIRECT: "https://owner:secret@example.com" })).not.toThrow(/secret/);
  });
});

describe("withStrictSsl", () => {
  it("asks for verify-full when the string says require", () => {
    expect(new URL(withStrictSsl(direct)).searchParams.get("sslmode")).toBe("verify-full");
  });

  it("leaves other settings alone", () => {
    const url = new URL(withStrictSsl(`${direct}&channel_binding=require`));
    expect(url.searchParams.get("channel_binding")).toBe("require");
    expect(url.password).toBe("secret");
  });
});
