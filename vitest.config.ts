import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./", import.meta.url)) } },
  // Database tests make many round trips; against a remote database (Neon, from India) one test can take a few seconds.
  test: { include: ["tests/**/*.test.ts"], environment: "node", testTimeout: 30_000 },
});
