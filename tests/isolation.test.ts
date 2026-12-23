import "dotenv/config";
import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool } from "@/lib/db/client";
import { createAppDb, withTenant, type Db } from "@/lib/db/tenant";

// Tenant isolation, tested the way the application runs: connected as app_user, never as the table owner.
// Needs a migrated database (DATABASE_URL_DIRECT for seeding and clean-up, APP_DATABASE_URL for the checks).
// Locally the tests skip when those are missing; CI sets REQUIRE_DB=1 so a missing database fails the build.

const ownerUrl = process.env.DATABASE_URL_DIRECT;
const appUrl = process.env.APP_DATABASE_URL;
const ready = Boolean(ownerUrl && appUrl);
if (!ready && process.env.REQUIRE_DB) throw new Error("REQUIRE_DB is set but DATABASE_URL_DIRECT / APP_DATABASE_URL are missing");

// Every table the application role can touch. keyCol is the column RLS compares with the tenant.
const TABLES = [
  { name: "tenants", keyCol: "id", appendOnly: false, canDelete: false },
  { name: "tenant_settings", keyCol: "tenant_id", appendOnly: false, canDelete: true },
  { name: "tenant_whatsapp", keyCol: "tenant_id", appendOnly: false, canDelete: true },
  { name: "tenant_sources", keyCol: "tenant_id", appendOnly: false, canDelete: true },
  { name: "inbox_events", keyCol: "tenant_id", appendOnly: false, canDelete: true },
  { name: "customers", keyCol: "tenant_id", appendOnly: false, canDelete: true },
  { name: "review_requests", keyCol: "tenant_id", appendOnly: false, canDelete: true },
  { name: "jobs", keyCol: "tenant_id", appendOnly: false, canDelete: true },
  { name: "message_sends", keyCol: "tenant_id", appendOnly: false, canDelete: true },
  { name: "link_events", keyCol: "tenant_id", appendOnly: false, canDelete: true },
  { name: "escalations", keyCol: "tenant_id", appendOnly: false, canDelete: true },
  { name: "suppressions", keyCol: "tenant_id", appendOnly: false, canDelete: true },
  { name: "audit_log", keyCol: "tenant_id", appendOnly: true, canDelete: false },
  { name: "secret_access_log", keyCol: "tenant_id", appendOnly: true, canDelete: false },
] as const;

// Tenant-scoped tables of phase 7 (login). They have their own tests in phase7.test.ts because their rows are made by sign-in
// and invite flows, not by the generic insert/update/delete checks below.
const LOGIN_TABLES = ["memberships", "invites"];

const token = () => randomBytes(16).toString("base64url");

/** Drizzle wraps database errors as "Failed query" and keeps the real reason in `cause`. Returns all of it. */
async function failure(statement: Promise<unknown>): Promise<string> {
  try {
    await statement;
  } catch (error) {
    let text = "";
    for (let e: unknown = error; e instanceof Error; e = e.cause) text += ` ${e.message}`;
    return text;
  }
  throw new Error("expected the statement to be refused, but it went through");
}

describe.skipIf(!ready)("tenant isolation (as app_user)", () => {
  let owner: Pool;
  let appPool: Pool;
  let db: Db;
  let a: { id: string; publicKey: string; linkToken: string; sourceId: string; customerId: string; wamid: string };
  let b: typeof a;

  async function seed(label: string) {
    const q = async (text: string, values: unknown[] = []) => (await owner.query(text, values)).rows[0];
    const tenant = await q("insert into tenants (name) values ($1) returning id", [`isolation-test ${label} ${Date.now()}`]);
    const t = tenant.id as string;
    const publicKey = token();
    const linkToken = token();
    await q("insert into tenant_settings (tenant_id, google_place_id) values ($1, $2)", [t, `place-${label}`]);
    await q("insert into tenant_whatsapp (tenant_id, phone_number_id) values ($1, $2)", [t, `pn-${label}`]);
    const source = await q("insert into tenant_sources (tenant_id, type, name, public_key) values ($1, 'webhook', 'PMS', $2) returning id", [t, publicKey]);
    const event = await q("insert into inbox_events (tenant_id, source_id, external_id, raw_payload) values ($1, $2, 'INV-1', '{}') returning id", [t, source.id]);
    const customer = await q("insert into customers (tenant_id, name, phone) values ($1, $2, $3) returning id", [t, `Customer ${label}`, "919876543210"]);
    const request = await q(
      "insert into review_requests (tenant_id, customer_id, inbox_event_id, run_at, link_token) values ($1, $2, $3, now(), $4) returning id",
      [t, customer.id, event.id, linkToken]
    );
    await q("insert into jobs (tenant_id, key, type, run_at) values ($1, 'send:1', 'send', now())", [t]);
    await q("insert into message_sends (tenant_id, request_id, send_key, provider_message_id) values ($1, $2, 'send:1', $3)", [t, request.id, `wamid.iso-${label}-${publicKey}`]);
    await q("insert into link_events (tenant_id, request_id) values ($1, $2)", [t, request.id]);
    await q("insert into escalations (tenant_id, request_id, note) values ($1, $2, 'private')", [t, request.id]);
    await q("insert into suppressions (tenant_id, phone, reason) values ($1, '919876500000', 'STOP')", [t]);
    await q("insert into audit_log (tenant_id, actor, action, entity) values ($1, 'test', 'create', 'tenant')", [t]);
    await q("insert into secret_access_log (tenant_id, field, actor) values ($1, 'access_token', 'test')", [t]);
    return { id: t, publicKey, linkToken, sourceId: source.id as string, customerId: customer.id as string, wamid: `wamid.iso-${label}-${publicKey}` };
  }

  const countAll = async (table: string, keyCol: string, tenant: string) =>
    Number((await owner.query(`select count(*)::int as n from ${table} where ${keyCol} = $1`, [tenant])).rows[0].n);

  beforeAll(async () => {
    owner = createPool(ownerUrl!, { max: 2 });
    appPool = createPool(appUrl!, { max: 4 });
    db = createAppDb(appPool);
    a = await seed("A");
    b = await seed("B");
  }, 120_000);

  afterAll(async () => {
    // Deleting the tenants removes everything seeded for them (ON DELETE CASCADE).
    if (owner && a && b) await owner.query("delete from tenants where id = any($1)", [[a.id, b.id]]);
    await owner?.end();
    await appPool?.end();
  }, 60_000);

  describe("how the database is set up", () => {
    it("control: the owner role does see both tenants, so the checks below are not passing by accident", async () => {
      const { rows } = await owner.query("select count(distinct tenant_id)::int as n from customers where tenant_id = any($1)", [[a.id, b.id]]);
      expect(rows[0].n).toBe(2);
      // The same query as app_user with no tenant set sees nothing.
      expect((await appPool.query("select count(*)::int as n from customers")).rows[0].n).toBe(0);
    });

    it("has forced row-level security and a policy on every table that has a tenant_id", async () => {
      const { rows } = await owner.query(`
        select c.relname, c.relrowsecurity, c.relforcerowsecurity,
               (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r'
          and (c.relname = 'tenants' or exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped))`);
      expect(rows.map((r) => r.relname).sort()).toEqual([...TABLES.map((t) => t.name), ...LOGIN_TABLES].sort());
      for (const row of rows) {
        expect(row.relrowsecurity, `${row.relname} has RLS enabled`).toBe(true);
        expect(row.relforcerowsecurity, `${row.relname} has RLS forced`).toBe(true);
        expect(row.policies, `${row.relname} has a policy`).toBeGreaterThanOrEqual(1);
      }
    });

    it("connects the application as a role that owns nothing and cannot bypass row-level security", async () => {
      const role = (await owner.query("select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb from pg_roles where rolname = 'app_user'")).rows[0];
      expect(role).toEqual({ rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false });
      const owned = await owner.query("select tablename from pg_tables where schemaname = 'public' and tableowner = 'app_user'");
      expect(owned.rows).toEqual([]);
      const me = (await appPool.query("select current_user as u")).rows[0].u;
      expect(me).toBe("app_user");
    });
  });

  describe.each(TABLES)("$name", ({ name, keyCol, appendOnly, canDelete }) => {
    it("shows no rows when no tenant is set", async () => {
      const { rows } = await appPool.query(`select count(*)::int as n from ${name}`);
      expect(rows[0].n).toBe(0);
    });

    it("shows a tenant only its own rows", async () => {
      await withTenant(db, a.id, async (tx) => {
        const other = await tx.execute(sql`select count(*)::int as n from ${sql.identifier(name)} where ${sql.identifier(keyCol)} = ${b.id}`);
        const mine = await tx.execute(sql`select count(*)::int as n from ${sql.identifier(name)}`);
        const own = await tx.execute(sql`select count(*)::int as n from ${sql.identifier(name)} where ${sql.identifier(keyCol)} = ${a.id}`);
        expect(other.rows[0].n).toBe(0);
        expect(mine.rows[0].n).toBe(own.rows[0].n);
        expect(own.rows[0].n).toBeGreaterThanOrEqual(1);
      });
    });

    it("lets a tenant change none of another tenant's rows", async () => {
      const before = await countAll(name, keyCol, b.id);
      await withTenant(db, a.id, async (tx) => {
        if (!appendOnly) {
          const updated = await tx.execute(sql`update ${sql.identifier(name)} set ${sql.identifier(keyCol)} = ${sql.identifier(keyCol)} where ${sql.identifier(keyCol)} = ${b.id} returning 1`);
          expect(updated.rows).toHaveLength(0);
        }
        if (canDelete) {
          const deleted = await tx.execute(sql`delete from ${sql.identifier(name)} where ${sql.identifier(keyCol)} = ${b.id} returning 1`);
          expect(deleted.rows).toHaveLength(0);
        }
      });
      expect(await countAll(name, keyCol, b.id)).toBe(before);
    });

    if (appendOnly) {
      it("can be added to and read, but never changed or deleted", async () => {
        const col = name === "audit_log" ? "action" : "field";
        expect(await failure(withTenant(db, a.id, (tx) => tx.execute(sql`update ${sql.identifier(name)} set ${sql.identifier(col)} = 'x'`)))).toMatch(/permission denied/);
        expect(await failure(withTenant(db, a.id, (tx) => tx.execute(sql`delete from ${sql.identifier(name)}`)))).toMatch(/permission denied/);
      });
    }
  });

  describe("writing across tenants", () => {
    it("refuses a row for another tenant, even from inside a tenant's own session", async () => {
      const inserts = [
        sql`insert into customers (tenant_id, name, phone) values (${b.id}, 'Sneaky', '919800000001')`,
        sql`insert into audit_log (tenant_id, actor, action, entity) values (${b.id}, 'x', 'x', 'x')`,
        sql`insert into suppressions (tenant_id, phone, reason) values (${b.id}, '919800000002', 'x')`,
      ];
      for (const statement of inserts) {
        expect(await failure(withTenant(db, a.id, (tx) => tx.execute(statement)))).toMatch(/row-level security/);
      }
    });

    it("refuses to move a tenant's own row to another tenant", async () => {
      const move = withTenant(db, a.id, (tx) => tx.execute(sql`update customers set tenant_id = ${b.id} where tenant_id = ${a.id}`));
      expect(await failure(move)).toMatch(/row-level security/);
    });

    it("refuses any insert when no tenant is set", async () => {
      await expect(appPool.query("insert into customers (tenant_id, name, phone) values ($1, 'x', '919800000003')", [a.id])).rejects.toThrow(/row-level security/);
    });

    it("cannot create or delete tenants", async () => {
      expect(await failure(withTenant(db, a.id, (tx) => tx.execute(sql`insert into tenants (name) values ('rogue')`)))).toMatch(/permission denied/);
      expect(await failure(withTenant(db, a.id, (tx) => tx.execute(sql`delete from tenants`)))).toMatch(/permission denied/);
    });

    it("cannot be pointed at another tenant's parent row (composite foreign keys, checked as the owner too)", async () => {
      await expect(
        owner.query("insert into review_requests (tenant_id, customer_id, run_at, link_token) values ($1, $2, now(), $3)", [a.id, b.customerId, token()])
      ).rejects.toThrow(/foreign key/);
      await expect(
        owner.query("insert into inbox_events (tenant_id, source_id, external_id, raw_payload) values ($1, $2, 'X-1', '{}')", [a.id, b.sourceId])
      ).rejects.toThrow(/foreign key/);
    });
  });

  describe("withTenant", () => {
    it("does not leak the tenant to the next user of the same connection", async () => {
      const single = createPool(appUrl!, { max: 1 });
      try {
        const oneConnection = createAppDb(single);
        await withTenant(oneConnection, a.id, async (tx) => {
          expect((await tx.execute(sql`select count(*)::int as n from customers`)).rows[0].n).toBe(1);
        });
        // The same connection is reused now, with no tenant set: it must see nothing.
        const { rows } = await single.query("select count(*)::int as n from customers");
        expect(rows[0].n).toBe(0);
        const setting = await single.query("select current_setting('app.tenant_id', true) as v");
        expect(setting.rows[0].v ?? "").toBe("");
      } finally {
        await single.end();
      }
    });

    it("rolls back everything when the work fails", async () => {
      await expect(
        withTenant(db, a.id, async (tx) => {
          await tx.execute(sql`insert into suppressions (tenant_id, phone, reason) values (${a.id}, '919800000009', 'temp')`);
          throw new Error("boom");
        })
      ).rejects.toThrow("boom");
      const left = await owner.query("select count(*)::int as n from suppressions where phone = '919800000009'");
      expect(left.rows[0].n).toBe(0);
    });

    it("refuses anything that is not a tenant id", async () => {
      await expect(withTenant(db, "not-a-uuid", async () => 1)).rejects.toThrow(/tenant id/);
      await expect(withTenant(db, "' or true --", async () => 1)).rejects.toThrow(/tenant id/);
    });
  });

  describe("the two lookups that happen before the tenant is known", () => {
    it("finds a webhook source by its public key", async () => {
      const { rows } = await appPool.query("select * from resolve_source($1)", [a.publicKey]);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ tenant_id: a.id, source_id: a.sourceId, enabled: true, tenant_status: "active" });
    });

    it("finds a request by its link token", async () => {
      const { rows } = await appPool.query("select * from resolve_link($1)", [b.linkToken]);
      expect(rows).toHaveLength(1);
      expect(rows[0].tenant_id).toBe(b.id);
    });

    it("finds nothing for a key or token that does not exist", async () => {
      expect((await appPool.query("select * from resolve_source($1)", [token()])).rows).toHaveLength(0);
      expect((await appPool.query("select * from resolve_link($1)", [token()])).rows).toHaveLength(0);
    });

    it("does not widen what the application can read directly", async () => {
      expect((await appPool.query("select count(*)::int as n from tenant_sources")).rows[0].n).toBe(0);
      expect((await appPool.query("select count(*)::int as n from review_requests")).rows[0].n).toBe(0);
    });
  });

  describe("the lookups added with sending", () => {
    it("finds a message by the id WhatsApp gave it, and nothing for an unknown id", async () => {
      const { rows } = await appPool.query("select * from resolve_message($1)", [b.wamid]);
      expect(rows).toHaveLength(1);
      expect(rows[0].tenant_id).toBe(b.id);
      expect((await appPool.query("select * from resolve_message($1)", [token()])).rows).toHaveLength(0);
    });

    it("finds every business that has a customer with a given number, and only those", async () => {
      const { rows } = await appPool.query("select tenant_id from resolve_phone($1)", ["919876543210"]);
      const ids = rows.map((r) => r.tenant_id);
      expect(ids).toEqual(expect.arrayContaining([a.id, b.id]));
      expect((await appPool.query("select * from resolve_phone($1)", ["911111111111"])).rows).toHaveLength(0);
    });

    it("hands out due jobs of every business to the tick, and leases them", async () => {
      const { rows } = await appPool.query("select id, tenant_id, attempts from claim_due_jobs(200, 120)");
      const mine = rows.filter((r) => [a.id, b.id].includes(r.tenant_id));
      expect(mine.map((r) => r.tenant_id).sort()).toEqual([a.id, b.id].sort());
      expect(mine.every((r) => r.attempts === 1)).toBe(true);
      const states = (await owner.query("select status from jobs where tenant_id = any($1)", [[a.id, b.id]])).rows;
      expect(states.every((r) => r.status === "running")).toBe(true);
    });

    it("is callable by the application role and by nobody else", async () => {
      for (const fn of ["claim_due_jobs(integer, integer)", "resolve_message(text)", "resolve_phone(text)"]) {
        const { rows } = await owner.query("select p.proacl::text as acl, p.prosecdef from pg_proc p where p.oid = $1::regprocedure", [fn]);
        expect(rows[0].prosecdef, `${fn} runs as its owner`).toBe(true);
        expect(rows[0].acl, `${fn} is not open to everyone`).not.toMatch(/(^|[{,])=X/);
        expect(rows[0].acl, `${fn} can be run by app_user`).toContain("app_user=X");
      }
    });

    it("lets the application keep platform facts such as the last tick, which carry no tenant data", async () => {
      await appPool.query("insert into system_state (key, value) values ($1, '{}') on conflict (key) do update set value = excluded.value", [`iso-test-${a.id}`]);
      expect((await appPool.query("select count(*)::int as n from system_state where key = $1", [`iso-test-${a.id}`])).rows[0].n).toBe(1);
      await owner.query("delete from system_state where key = $1", [`iso-test-${a.id}`]);
    });
  });

  describe("duplicates", () => {
    it("drops a repeated event id within a tenant but allows the same id in another tenant", async () => {
      await expect(
        owner.query("insert into inbox_events (tenant_id, source_id, external_id, raw_payload) values ($1, $2, 'INV-1', '{}')", [a.id, a.sourceId])
      ).rejects.toThrow(/inbox_events_dedupe_key/);
      await owner.query("insert into inbox_events (tenant_id, source_id, external_id, raw_payload) values ($1, $2, 'INV-2', '{}')", [a.id, a.sourceId]);
      await owner.query("insert into inbox_events (tenant_id, source_id, external_id, raw_payload) values ($1, $2, 'INV-2', '{}')", [b.id, b.sourceId]);
    });

    it("never records the same send twice", async () => {
      const requestId = (await owner.query("select id from review_requests where tenant_id = $1", [a.id])).rows[0].id;
      await expect(
        owner.query("insert into message_sends (tenant_id, request_id, send_key) values ($1, $2, 'send:1')", [a.id, requestId])
      ).rejects.toThrow(/message_sends_tenant_key_key/);
    });
  });
});
