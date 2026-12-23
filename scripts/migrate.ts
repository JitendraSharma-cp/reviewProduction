import "dotenv/config";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb, createPool } from "../lib/db/client";
import { loadEnv } from "../lib/env";

// Runs the SQL files in ./drizzle as the table owner, over the direct connection.
async function main() {
  const pool = createPool(loadEnv().DATABASE_URL_DIRECT, { max: 1 });
  try {
    await migrate(createDb(pool), { migrationsFolder: "./drizzle" });
    console.log("Migrations applied.");
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(String(error).replace(/postgres(ql)?:\/\/\S+/g, "<url>"));
  process.exit(1);
});
