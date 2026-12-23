import "dotenv/config";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";
import { backupKey, countRows, decryptBackup, drillRestore, encryptBackup, readBackup } from "../lib/backup";
import { withStrictSsl } from "../lib/db/client";
import { loadEnv } from "../lib/env";

// npm run backup                      writes backups/feedback-<time>.fpb (encrypted) and prints the row counts
// npm run backup -- --drill <file>    restores that file into a scratch schema, checks every table's count, drops the schema
//
// Run the drill after every change to the schema and at least monthly (see plan/12-operations.md).

async function main() {
  const env = loadEnv();
  const key = backupKey(env);
  const owner = new Pool({ connectionString: withStrictSsl(env.DATABASE_URL_DIRECT), max: 1 });
  try {
    const drill = process.argv.indexOf("--drill");
    if (drill > 0) {
      const file = process.argv[drill + 1];
      if (!file) throw new Error("Give the backup file: npm run backup -- --drill backups/<file>.fpb");
      const data = decryptBackup(readFileSync(file), key);
      const expected = countRows(data);
      const restored = await drillRestore(owner, data);
      const wrong = Object.keys(expected).filter((name) => expected[name] !== restored[name]);
      console.log(`Backup from ${data.createdAt}`);
      for (const [name, n] of Object.entries(restored)) console.log(`  ${name.padEnd(18)} ${String(n).padStart(7)} rows${expected[name] === n ? "" : "   MISMATCH"}`);
      if (wrong.length) throw new Error(`Drill failed: row counts differ for ${wrong.join(", ")}`);
      console.log("Drill passed: every table restored with the same number of rows. Scratch schema dropped.");
      return;
    }
    const data = await readBackup(owner);
    mkdirSync("backups", { recursive: true });
    const file = join("backups", `feedback-${data.createdAt.replace(/[:.]/g, "-")}.fpb`);
    writeFileSync(file, encryptBackup(data, key), { mode: 0o600 });
    console.log(`Wrote ${file}`);
    for (const [name, n] of Object.entries(countRows(data))) console.log(`  ${name.padEnd(18)} ${String(n).padStart(7)} rows`);
  } finally {
    await owner.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
