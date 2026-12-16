/** Test-only accounts for the isolated e2e databases (e2e/.data). Never used anywhere else. */
export const E2E_ADMIN = {
  email: "e2e-admin@example.com",
  password: "e2e-admin-password-1",
  name: "E2E Admin",
} as const;

/** Signed-in storage state of the admin on each e2e server (written by global-setup). */
export const ADMIN_STATE = "e2e/.data/admin.json";
export const ADMIN_NOAI_STATE = "e2e/.data/admin-noai.json";

export const AI_URL = "http://127.0.0.1:3100";
export const NOAI_URL = "http://127.0.0.1:3101";
