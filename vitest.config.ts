import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./", import.meta.url)) } },
  // Database tests make many round trips; against a remote database (Neon, from India) one test can take a few seconds.
  // Test files run one after another: they share one database, and the job tick works on every tenant at once.
  test: { include: ["tests/**/*.test.ts"], environment: "node", setupFiles: ["tests/setup.ts"], testTimeout: 30_000, fileParallelism: false },
});
