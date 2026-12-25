import "dotenv/config";
import { readFileSync } from "node:fs";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb, createPool } from "../lib/db/client";
import { outOfOrder, type JournalEntry } from "../lib/db/journal";
import { loadEnv } from "../lib/env";

// Runs the SQL files in ./drizzle as the table owner, over the direct connection.
async function main() {
  const { entries } = JSON.parse(readFileSync("./drizzle/meta/_journal.json", "utf8")) as { entries: JournalEntry[] };
  const late = outOfOrder(entries);
  if (late.length) throw new Error(`These migrations would be skipped: ${late.join(", ")}. Give each a "when" in drizzle/meta/_journal.json that is later than the one before it.`);

  const pool = createPool(loadEnv().DATABASE_URL_DIRECT, { max: 1 });
  try {
    await migrate(createDb(pool), { migrationsFolder: "./drizzle" });
    // Count what the database says it has, rather than trusting that nothing was passed over.
    const applied = Number((await pool.query("select count(*) as n from drizzle.__drizzle_migrations")).rows[0].n);
    if (applied < entries.length) throw new Error(`Only ${applied} of ${entries.length} migrations are applied.`);
    console.log(`Migrations applied (${applied} of ${entries.length}).`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(String(error).replace(/postgres(ql)?:\/\/\S+/g, "<url>"));
  process.exit(1);
});
