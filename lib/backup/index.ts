import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Pool } from "pg";

// Logical backup of every table, written and read by Node alone (no pg_dump needed, so it runs the same on a laptop, in CI
// and on a small server). It is DATA ONLY: the tables themselves come from the migrations, so restoring means "run the
// migrations, then load this". Tenant WhatsApp tokens stay encrypted exactly as stored, so the MASTER_KEY is needed to
// use them after a restore; keep it somewhere that is not the database and not these files.
//
// File format:  FPB1 | 12-byte nonce | AES-256-GCM(gzip(JSON)) | 16-byte tag.   The JSON has one array of rows per table.

const MAGIC = Buffer.from("FPB1");

/** Parents before children, so a restore never meets a missing foreign key. */
export const BACKUP_TABLES = [
  "tenants", "tenant_settings", "tenant_whatsapp", "tenant_sources", "inbox_events", "customers", "review_requests", "jobs",
  "message_sends", "link_events", "escalations", "suppressions", "audit_log", "secret_access_log", "rate_limits", "system_state",
  "users", "accounts", "two_factors", "memberships", "invites",
] as const;
// Not backed up on purpose: sessions and verifications (people just sign in again), auth_rate_limits.

export type BackupData = { version: 1; createdAt: string; tables: Record<string, Record<string, unknown>[]> };

export function backupKey(env: { BACKUP_KEY?: string; MASTER_KEY?: string }): Buffer {
  if (env.BACKUP_KEY) return Buffer.from(env.BACKUP_KEY, "base64");
  if (!env.MASTER_KEY) throw new Error("Set BACKUP_KEY (or MASTER_KEY) so backups can be encrypted.");
  return Buffer.from(hkdfSync("sha256", Buffer.from(env.MASTER_KEY, "base64"), Buffer.from("feedback-platform/backup"), Buffer.from("v1"), 32));
}

export function encryptBackup(data: BackupData, key: Buffer): Buffer {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(MAGIC);
  const body = Buffer.concat([cipher.update(gzipSync(Buffer.from(JSON.stringify(data)))), cipher.final()]);
  return Buffer.concat([MAGIC, nonce, body, cipher.getAuthTag()]);
}

export function decryptBackup(file: Buffer, key: Buffer): BackupData {
  if (file.length < MAGIC.length + 12 + 16 || !file.subarray(0, 4).equals(MAGIC)) throw new Error("Not a backup file.");
  const decipher = createDecipheriv("aes-256-gcm", key, file.subarray(4, 16));
  decipher.setAAD(MAGIC);
  decipher.setAuthTag(file.subarray(file.length - 16));
  try {
    const plain = Buffer.concat([decipher.update(file.subarray(16, file.length - 16)), decipher.final()]);
    return JSON.parse(gunzipSync(plain).toString("utf8")) as BackupData;
  } catch {
    throw new Error("The backup could not be decrypted (wrong key, or the file is damaged or changed).");
  }
}

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** Reads every table as the table owner inside one snapshot, so the rows agree with each other. */
export async function readBackup(owner: Pool): Promise<BackupData> {
  const client = await owner.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const tables: BackupData["tables"] = {};
    for (const name of BACKUP_TABLES) tables[name] = (await client.query(`SELECT row_to_json(t) AS r FROM ${ident(name)} t`)).rows.map((row) => row.r);
    await client.query("COMMIT");
    return { version: 1, createdAt: new Date().toISOString(), tables };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export function countRows(data: BackupData): Record<string, number> {
  return Object.fromEntries(Object.entries(data.tables).map(([name, rows]) => [name, rows.length]));
}

/**
 * A restore drill: loads the backup into a scratch schema (same columns as the real tables, no constraints or policies that
 * would get in the way), returns the row count per table, and drops the schema again. It never touches the real tables.
 */
export async function drillRestore(owner: Pool, data: BackupData, schema = `restore_drill_${Date.now()}`): Promise<Record<string, number>> {
  if (!/^[a-z_][a-z0-9_]{0,40}$/.test(schema)) throw new Error("Bad schema name.");
  const client = await owner.connect();
  const counts: Record<string, number> = {};
  try {
    await client.query(`CREATE SCHEMA ${ident(schema)}`);
    for (const name of BACKUP_TABLES) {
      await client.query(`CREATE TABLE ${ident(schema)}.${ident(name)} (LIKE public.${ident(name)})`);
      const rows = data.tables[name] ?? [];
      for (let i = 0; i < rows.length; i += 500) {
        await client.query(`INSERT INTO ${ident(schema)}.${ident(name)} SELECT * FROM jsonb_populate_recordset(NULL::public.${ident(name)}, $1::jsonb)`, [JSON.stringify(rows.slice(i, i + 500))]);
      }
      counts[name] = (await client.query(`SELECT count(*)::int AS n FROM ${ident(schema)}.${ident(name)}`)).rows[0].n;
    }
    return counts;
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS ${ident(schema)} CASCADE`).catch(() => undefined);
    client.release();
  }
}
