import { defineConfig } from "drizzle-kit";

// Migrations run as the table owner over the direct (non-pooled) connection.
export default defineConfig({
  dialect: "postgresql",
  schema: "./lib/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: process.env.DATABASE_URL_DIRECT ?? "" },
});
