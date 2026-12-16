import { defineConfig, devices } from "@playwright/test";
import { ADMIN_STATE, AI_URL } from "./e2e/accounts";

/**
 * End-to-end tests run against production builds (`pnpm build` first) with
 * isolated databases in e2e/.data — never the real data/vocabflow.db.
 *  - port 3100: mocked AI provider (AI flows without paid calls)
 *  - port 3101: no AI credentials at all (core learning must still work)
 *
 * The servers are project servers, not top-level ones, so they start after global setup has
 * created the databases and signed in the admin (see e2e/global-setup.ts). Tests run as that
 * admin by default (`storageState`); e2e/05-no-ai.spec.ts switches to the 3101 admin and
 * e2e/06-auth.spec.ts creates its own signed-out and new-user contexts.
 */
const common = "pnpm exec next start --hostname 127.0.0.1";
/** No real AI key, no Google sign-in, no ADMIN_EMAIL restriction, origin taken from the Host header. */
const authEnv = { APP_URL: "", ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" };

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
    baseURL: AI_URL,
    storageState: ADMIN_STATE,
    // Writes must come from the app's own origin (CSRF guard). Browsers send it; this makes the
    // `request` fixture send it too.
    extraHTTPHeaders: { origin: AI_URL },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
      webServer: [
        {
          command: `${common} --port 3100`,
          url: `${AI_URL}/api/health`,
          env: { ...authEnv, DATABASE_URL: "file:./e2e/.data/e2e.db", AI_PROVIDER: "mock", OPENAI_API_KEY: "", LOG_LEVEL: "warn" },
          reuseExistingServer: false,
          timeout: 120_000,
        },
        {
          command: `${common} --port 3101`,
          url: "http://127.0.0.1:3101/api/health",
          env: {
            ...authEnv,
            DATABASE_URL: "file:./e2e/.data/e2e-noai.db",
            AI_PROVIDER: "",
            OPENAI_API_KEY: "",
            OPENAI_MODEL: "",
            LOG_LEVEL: "warn",
          },
          reuseExistingServer: false,
          timeout: 120_000,
        },
      ],
    },
  ],
});
