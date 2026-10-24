import { defineConfig } from "@playwright/test";
import { loadTestEnv } from "./tests/setup/loadTestEnv";

loadTestEnv(); // refuses to continue unless DATABASE_URL/DIRECT_URL are *_test databases

const PORT = Number(process.env.E2E_PORT ?? 3100);

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 120_000,
  expect: { timeout: 20_000 },
  workers: 1, // one shared test DB
  fullyParallel: false,
  reporter: [["list"]],
  globalSetup: "./tests/setup/e2eGlobalSetup.ts",
  // Service workers are blocked by default so they can never interfere with the other tests' network checks; the PWA tests allow them.
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure", actionTimeout: 20_000, serviceWorkers: "block" },
  webServer: {
    command: `npx next dev -p ${PORT}`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: false,
    timeout: 180_000,
    // Explicit env so the dev DB in .env can never be picked up.
    env: {
      DATABASE_URL: process.env.DATABASE_URL!,
      DIRECT_URL: process.env.DIRECT_URL!,
      AUTH_SECRET: process.env.AUTH_SECRET!,
      PUBLIC_BASE_URL: `http://localhost:${PORT}`,
      NEXT_TELEMETRY_DISABLED: "1",
      NEXT_DIST_DIR: ".next-e2e", // separate from the `.next` your own dev server uses
      NEXT_PUBLIC_ENABLE_SW: "1", // register the service worker in this dev server (it is off in normal development)
    },
  },
});
