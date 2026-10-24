import { defineConfig } from "vitest/config";
import { resolve } from "path";
import { loadTestEnv } from "./tests/setup/loadTestEnv";

loadTestEnv(); // must run before anything can construct a PrismaClient

export default defineConfig({
  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
      "server-only": resolve(__dirname, "tests/setup/empty.ts"),
    },
  },
  test: {
    include: ["tests/integration/**/*.test.ts"],
    globalSetup: ["tests/setup/globalSetup.ts"],
    setupFiles: ["tests/setup/mocks.ts"],
    fileParallelism: false, // all files share one test DB
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
