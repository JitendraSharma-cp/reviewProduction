import { beforeEach, describe, expect, it, vi } from "vitest";

// The tick and health routes with the database and the tick itself replaced, so these tests never claim a real job.

const runTick = vi.fn();
const lastTickAt = vi.fn();
vi.mock("@/lib/db/app", () => ({ getAppDb: () => ({}) }));
vi.mock("@/lib/jobs/handlers", () => ({ defaultHandlers: () => ({}) }));
vi.mock("@/lib/jobs/tick", () => ({ runTick: (...args: unknown[]) => runTick(...args), lastTickAt: (...args: unknown[]) => lastTickAt(...args) }));

const SECRET = "tick-secret-0123456789";
const post = (headers: Record<string, string> = {}) => new Request("http://localhost/api/jobs/tick", { method: "POST", headers });

describe("POST /api/jobs/tick", () => {
  beforeEach(() => {
    runTick.mockReset();
    process.env.TICK_SECRET = SECRET;
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("refuses a call without the secret, or with a wrong one, and runs nothing", async () => {
    const { POST } = await import("@/app/api/jobs/tick/route");
    expect((await POST(post())).status).toBe(401);
    expect((await POST(post({ "x-tick-secret": "wrong" }))).status).toBe(401);
    expect((await POST(post({ authorization: "Bearer wrong" }))).status).toBe(401);
    expect(runTick).not.toHaveBeenCalled();
  });

  it("refuses everything when no secret is configured", async () => {
    delete process.env.TICK_SECRET;
    const { POST } = await import("@/app/api/jobs/tick/route");
    expect((await POST(post({ "x-tick-secret": "" }))).status).toBe(401);
    expect((await POST(post({ "x-tick-secret": "anything" }))).status).toBe(401);
    expect(runTick).not.toHaveBeenCalled();
  });

  it("runs the tick for the right secret, in a header or as a bearer token, and answers a few bytes", async () => {
    runTick.mockResolvedValue({ claimed: 2, done: 2, retried: 0, dead: 0, released: 0 });
    const { POST } = await import("@/app/api/jobs/tick/route");
    for (const headers of [{ "x-tick-secret": SECRET }, { authorization: `Bearer ${SECRET}` }] as Array<Record<string, string>>) {
      const res = await POST(post(headers));
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({ ok: true, n: 2 });
      expect(text.length).toBeLessThan(100);
    }
    expect(runTick).toHaveBeenCalledTimes(2);
  });

  it("answers 500 when the tick itself breaks, so cron-job.org counts the failure", async () => {
    runTick.mockImplementation(async () => {
      throw new Error("database down");
    });
    const { POST } = await import("@/app/api/jobs/tick/route");
    expect((await POST(post({ "x-tick-secret": SECRET }))).status).toBe(500);
  });

  it("is not reachable with GET", async () => {
    const { GET } = await import("@/app/api/jobs/tick/route");
    expect(GET().status).toBe(404);
  });
});

describe("GET /api/health/ticks", () => {
  beforeEach(() => {
    lastTickAt.mockReset();
  });

  it("is healthy while the tick ran in the last ten minutes", async () => {
    lastTickAt.mockResolvedValue(new Date(Date.now() - 60_000));
    const { GET } = await import("@/app/api/health/ticks/route");
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, ageSeconds: 60 });
  });

  it("answers 503 when the tick is overdue, never ran, or cannot be read", async () => {
    const { GET } = await import("@/app/api/health/ticks/route");
    lastTickAt.mockResolvedValue(new Date(Date.now() - 11 * 60_000));
    expect((await GET()).status).toBe(503);
    lastTickAt.mockResolvedValue(null);
    expect((await GET()).status).toBe(503);
    lastTickAt.mockImplementation(async () => {
      throw new Error("down");
    });
    expect((await GET()).status).toBe(503);
  });
});
