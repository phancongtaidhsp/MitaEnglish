import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests run against production builds (`pnpm build` first) with
 * isolated databases in e2e/.data — never the real data/vocabflow.db.
 *  - port 3100: mocked AI provider (AI flows without paid calls)
 *  - port 3101: no AI credentials at all (core learning must still work)
 */
const common = "pnpm exec next start --hostname 127.0.0.1";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL: "http://127.0.0.1:3100",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    viewport: { width: 1440, height: 900 },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: [
    {
      command: `${common} --port 3100`,
      url: "http://127.0.0.1:3100/api/health",
      env: { DATABASE_URL: "file:./e2e/.data/e2e.db", AI_PROVIDER: "mock", OPENAI_API_KEY: "", LOG_LEVEL: "warn" },
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `${common} --port 3101`,
      url: "http://127.0.0.1:3101/api/health",
      env: { DATABASE_URL: "file:./e2e/.data/e2e-noai.db", AI_PROVIDER: "", OPENAI_API_KEY: "", OPENAI_MODEL: "", LOG_LEVEL: "warn" },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
