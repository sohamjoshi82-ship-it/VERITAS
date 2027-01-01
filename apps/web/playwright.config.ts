import { defineConfig, devices } from "@playwright/test";

/**
 * VERITAS end-to-end configuration.
 *
 * Runs against the Dockerised stack:
 *   - web → http://localhost:3000 (Next.js)
 *   - api → http://localhost:8000 (FastAPI)
 *
 * Demo data (faculty + student accounts, published assessments, sample
 * submissions) is seeded idempotently in globalSetup through the real API so the
 * specs never depend on a hand-populated database.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
