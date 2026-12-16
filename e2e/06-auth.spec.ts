import { expect, test, type Page } from "@playwright/test";
import { ADMIN_STATE, AI_URL } from "./accounts";
import { apiJson, failOnPageErrors, introduce, readyUnlearned, rid } from "./helpers";

/** Test-only password for the learners these tests register on the isolated e2e database. */
const PASSWORD = "e2e-learner-password-1";

async function register(page: Page, name: string, email: string) {
  await page.goto("/register");
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
}

/** The "Reviews done (today)" figure on the dashboard. */
const reviewsDone = (page: Page) => page.locator("dt", { hasText: "Reviews done" }).locator("xpath=following-sibling::dd[1]");

test.describe("accounts and sign-in", () => {
  // These tests start signed out; the admin is opened in a context of its own where needed.
  test.use({ storageState: { cookies: [], origins: [] } });

  test("a signed-out visit redirects to sign-in and keeps the page to return to", async ({ page }) => {
    const check = failOnPageErrors(page);
    await page.goto("/learn");
    await expect(page).toHaveURL(`${AI_URL}/login?next=%2Flearn`);
    await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
    const res = await page.request.get("/api/stats");
    expect(res.status()).toBe(401);
    check();
  });

  test("register, sign out, then sign back in and return to the requested page", async ({ page }) => {
    const check = failOnPageErrors(page);
    const name = "Minh Learner";
    const email = `${rid("learner")}@example.com`;
    await register(page, name, email);
    await page.waitForURL(`${AI_URL}/`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/Good (morning|afternoon|evening|night)/);

    await page.getByRole("button", { name: `Account menu for ${name}` }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await page.waitForURL(`${AI_URL}/login`);

    await page.goto("/learn");
    await expect(page).toHaveURL(`${AI_URL}/login?next=%2Flearn`);
    // The same email typed differently refers to the same account.
    await page.getByLabel("Email").fill(`  ${email.toUpperCase()} `);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(`${AI_URL}/learn`);
    await expect(page.getByRole("heading", { level: 1, name: /Today's Learning/ })).toBeVisible();
    check();
  });

  test("users see only their own progress, and the admin grants AI access", async ({ browser, page }) => {
    const name = "Lan Learner";
    const email = `${rid("learner")}@example.com`;
    await register(page, name, email);
    await page.waitForURL(`${AI_URL}/`);

    // The admin, in a second browser context, has reviewed a word today.
    const adminContext = await browser.newContext({ storageState: ADMIN_STATE, baseURL: AI_URL, extraHTTPHeaders: { origin: AI_URL } });
    const admin = await adminContext.newPage();
    const checkAdmin = failOnPageErrors(admin);
    const [word] = await readyUnlearned(admin.request, 1);
    await introduce(admin.request, [word!.id]);
    const detail = await apiJson<{ learning: { cards: { id: string }[] } }>(admin.request, "GET", `/api/vocabulary/${word!.id}`);
    await apiJson(admin.request, "POST", "/api/review", { cardId: detail.learning.cards[0]!.id, rating: 3, clientRequestId: rid("auth") });
    await admin.goto("/");
    await expect(reviewsDone(admin)).not.toHaveText("0");

    // The new user starts from zero on the same shared library.
    await page.reload();
    await expect(reviewsDone(page)).toHaveText("0");
    const mine = await apiJson<{ learning: { cards: unknown[]; progress: unknown } }>(page.request, "GET", `/api/vocabulary/${word!.id}`);
    expect(mine.learning.cards).toEqual([]);
    expect(mine.learning.progress).toBeNull();
    // The admin page does not exist for a normal user. (The status stays 200: the app shell has
    // already streamed behind loading.tsx when the page calls notFound().)
    await page.goto("/admin");
    await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
    await expect(page.getByRole("switch", { name: /AI access for/ })).toHaveCount(0);

    // No AI until an administrator grants it.
    await page.goto("/tutor");
    await expect(page.getByText("AI Tutor is not available for your account")).toBeVisible();
    await expect(page.getByLabel("Message to the tutor")).toHaveCount(0);

    await admin.goto("/admin");
    await admin.getByLabel("Search users").fill(email);
    const aiSwitch = admin.getByRole("switch", { name: `AI access for ${name}` });
    await expect(aiSwitch).toHaveAttribute("aria-checked", "false");
    await aiSwitch.click();
    await expect(aiSwitch).toHaveAttribute("aria-checked", "true");

    // With the (mock) provider, the user can now write to the tutor.
    await page.goto("/tutor");
    await expect(page.getByText("AI Tutor is not available for your account")).toHaveCount(0);
    await page.getByLabel("Message to the tutor").fill("How do I use 'mitigate' at work?");
    await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();

    checkAdmin();
    await adminContext.close();
  });
});
