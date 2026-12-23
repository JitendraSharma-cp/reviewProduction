import { randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { contentSecurityPolicy, securityHeaders } from "../config/security-headers.mjs";
import { BACKUP_TABLES, backupKey, countRows, decryptBackup, drillRestore, encryptBackup, readBackup, type BackupData } from "@/lib/backup";
import { log, redactFields } from "@/lib/log";
import { buildEvent, parseDsn, reportError, scrubText } from "@/lib/observability/report";
import { dbReady, openTestDb, type TestDb } from "./helpers/db";
import { seedRequest, seedTenant } from "./helpers/seed";

describe("security headers", () => {
  const prod = Object.fromEntries(securityHeaders({ dev: false }).map((h) => [h.key, h.value]));
  const dev = Object.fromEntries(securityHeaders({ dev: true }).map((h) => [h.key, h.value]));

  it("forbids framing, sniffing and plugins, and limits where forms and base URLs can point", () => {
    expect(prod["X-Frame-Options"]).toBe("DENY");
    expect(prod["X-Content-Type-Options"]).toBe("nosniff");
    expect(prod["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    const csp = prod["Content-Security-Policy"];
    for (const part of ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "default-src 'self'"]) expect(csp).toContain(part);
  });
  it("allows only Cloudflare Turnstile as a third party, and no eval in production", () => {
    const csp = contentSecurityPolicy({ dev: false });
    expect(csp.match(/https:\/\/[\w.-]+/g)?.every((url) => url === "https://challenges.cloudflare.com")).toBe(true);
    expect(csp).not.toContain("unsafe-eval");
    expect(contentSecurityPolicy({ dev: true })).toContain("unsafe-eval");
  });
  it("sends HSTS in production only", () => {
    expect(prod["Strict-Transport-Security"]).toContain("max-age=");
    expect(dev["Strict-Transport-Security"]).toBeUndefined();
  });
});

describe("logs", () => {
  afterEach(() => vi.restoreAllMocks());

  it("replaces values under sensitive-looking keys, keeps ids, and cuts very long text", () => {
    const out = redactFields({ tenantId: "t1", requestId: "r1", jobId: "j1", accessToken: "EAAB", password: "p", phone: "919876543210", customerEmail: "a@b.c", note: "private", ok: 3, long: "x".repeat(900) });
    expect(out).toMatchObject({ tenantId: "t1", requestId: "r1", jobId: "j1", accessToken: "[redacted]", password: "[redacted]", phone: "[redacted]", customerEmail: "[redacted]", note: "[redacted]", ok: 3 });
    expect((out.long as string).length).toBeLessThan(510);
  });
  it("writes one JSON line per event, and errors go to stderr", () => {
    const out = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    log("info", "hello", { tenantId: "t1", token: "secret" });
    log("error", "boom", { jobId: "j1" });
    const line = JSON.parse(out.mock.calls[0][0] as string);
    expect(line).toMatchObject({ level: "info", message: "hello", tenantId: "t1", token: "[redacted]" });
    expect(JSON.parse(err.mock.calls[0][0] as string)).toMatchObject({ level: "error", message: "boom", jobId: "j1" });
  });
});

describe("error reporting", () => {
  const saved = process.env.SENTRY_DSN;
  beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => undefined));
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (saved === undefined) delete process.env.SENTRY_DSN;
    else process.env.SENTRY_DSN = saved;
  });

  it("reads a Sentry DSN and refuses anything else", () => {
    expect(parseDsn("https://abc123@o1.ingest.sentry.io/4501")).toEqual({ endpoint: "https://o1.ingest.sentry.io/api/4501/envelope/", key: "abc123" });
    for (const bad of [undefined, "", "not a url", "https://o1.ingest.sentry.io/4501", "https://abc@o1.ingest.sentry.io/x"]) expect(parseDsn(bad)).toBeNull();
  });
  it("masks numbers and addresses in anything it sends, and only passes known id tags", () => {
    expect(scrubText("duplicate key (phone)=(919876543210) for jane@example.com")).toBe("duplicate key (phone)=([number]) for [email]");
    const event = buildEvent("failed for 919876543210", { tenantId: "t1", phone: "919876543210", token: "x", attempts: 3 }, new Error("row (919876543210) bad"));
    expect(event.tags).toEqual({ tenantId: "t1", attempts: "3" });
    const text = JSON.stringify(event);
    expect(text).not.toContain("919876543210");
    expect(text).not.toContain("token");
  });
  it("posts an envelope to the project's endpoint when a DSN is set", async () => {
    process.env.SENTRY_DSN = "https://abc123@o1.ingest.sentry.io/4501";
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    reportError("tick failed", { jobId: "j1" }, new Error("boom"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://o1.ingest.sentry.io/api/4501/envelope/");
    expect(init.headers["x-sentry-auth"]).toContain("sentry_key=abc123");
    const [header, item, payload] = (init.body as string).split("\n").map((l) => JSON.parse(l));
    expect(item).toEqual({ type: "event" });
    expect(header.event_id).toBe(payload.event_id);
    expect(payload).toMatchObject({ level: "error", message: { formatted: "tick failed" }, tags: { jobId: "j1" } });
  });
  it("does nothing without a DSN, and a failing send never throws", async () => {
    delete process.env.SENTRY_DSN;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    reportError("x");
    expect(fetchMock).not.toHaveBeenCalled();
    process.env.SENTRY_DSN = "https://abc123@o1.ingest.sentry.io/4501";
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));
    expect(() => reportError("x")).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
});

describe("backup file", () => {
  const key = randomBytes(32);
  const data: BackupData = { version: 1, createdAt: "2026-12-23T00:00:00.000Z", tables: { tenants: [{ id: "a", name: "Café" }], customers: [] } };

  it("round-trips, and the file is not readable without the key", () => {
    const file = encryptBackup(data, key);
    expect(file.subarray(0, 4).toString()).toBe("FPB1");
    expect(file.toString("latin1")).not.toContain("Café");
    expect(decryptBackup(file, key)).toEqual(data);
    expect(countRows(data)).toEqual({ tenants: 1, customers: 0 });
  });
  it("refuses a wrong key, a changed byte, a truncated file and a different file type", () => {
    const file = encryptBackup(data, key);
    expect(() => decryptBackup(file, randomBytes(32))).toThrow(/could not be decrypted/);
    const flipped = Buffer.from(file);
    flipped[30] ^= 1;
    expect(() => decryptBackup(flipped, key)).toThrow(/could not be decrypted/);
    expect(() => decryptBackup(file.subarray(0, 20), key)).toThrow();
    expect(() => decryptBackup(Buffer.from("hello world, not a backup file at all"), key)).toThrow(/Not a backup/);
  });
  it("uses BACKUP_KEY when set, else a key derived from MASTER_KEY, else asks for one", () => {
    const explicit = randomBytes(32).toString("base64");
    const master = randomBytes(32).toString("base64");
    expect(backupKey({ BACKUP_KEY: explicit, MASTER_KEY: master }).equals(Buffer.from(explicit, "base64"))).toBe(true);
    const derived = backupKey({ MASTER_KEY: master });
    expect(derived).toHaveLength(32);
    expect(derived.equals(Buffer.from(master, "base64"))).toBe(false);
    expect(derived.equals(backupKey({ MASTER_KEY: master }))).toBe(true);
    expect(() => backupKey({})).toThrow(/BACKUP_KEY/);
  });
});

describe.skipIf(!dbReady)("backup and restore drill (real database)", () => {
  let t: TestDb;
  beforeAll(() => {
    t = openTestDb();
  });
  afterAll(async () => {
    await t.close();
  }, 60_000);

  it("covers every table that holds data, and leaves out only the ones that do not need saving", async () => {
    const { rows } = await t.owner.query("select tablename from pg_tables where schemaname = 'public' order by 1");
    const skipped = new Set(["sessions", "verifications", "auth_rate_limits"]);
    const missing = rows.map((r) => r.tablename as string).filter((name) => !BACKUP_TABLES.includes(name as never) && !skipped.has(name) && !name.startsWith("__drizzle"));
    expect(missing, "a table was added without adding it to BACKUP_TABLES").toEqual([]);
  });

  it("backs up a business's rows, restores them into a scratch schema with the same counts, and cleans up", async () => {
    const tenantId = await seedTenant(t, "backup");
    const req = await seedRequest(t, tenantId, { name: "Backup Customer", job: true });
    const data = await readBackup(t.owner);
    expect(data.tables.tenants.some((row) => row.id === tenantId)).toBe(true);
    expect(data.tables.review_requests.some((row) => row.id === req.requestId)).toBe(true);
    const key = randomBytes(32);
    const reopened = decryptBackup(encryptBackup(data, key), key);
    const restored = await drillRestore(t.owner, reopened);
    expect(restored).toEqual(countRows(data));
    expect(restored.tenants).toBeGreaterThanOrEqual(1);
    const left = await t.owner.query("select count(*)::int as n from pg_namespace where nspname like 'restore_drill%'");
    expect(left.rows[0].n).toBe(0);
  }, 120_000);

  it("refuses a dangerous schema name", async () => {
    await expect(drillRestore(t.owner, { version: 1, createdAt: "", tables: {} }, 'x"; drop schema public cascade; --')).rejects.toThrow("Bad schema name");
  });
});
