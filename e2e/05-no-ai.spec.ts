import { expect, test } from "@playwright/test";
import { ADMIN_NOAI_STATE, NOAI_URL } from "./accounts";
import { failOnPageErrors } from "./helpers";

// This server runs without any AI credentials, on its own database with its own admin.
test.use({ baseURL: NOAI_URL, storageState: ADMIN_NOAI_STATE, extraHTTPHeaders: { origin: NOAI_URL } });

test.describe("without AI credentials", () => {
  test("AI features explain they are unavailable", async ({ page }) => {
    const check = failOnPageErrors(page);
    await page.goto("/tutor");
    await expect(page.getByText("AI Tutor is not configured")).toBeVisible();
    await expect(page.getByText(/OPENAI_API_KEY/).first()).toBeVisible();
    await page.goto("/import");
    await expect(page.getByRole("switch", { name: "Generate complete entries" })).toBeDisabled();
    check();
  });

  test("core learning works: library, detail, daily session and review", async ({ page }) => {
    const check = failOnPageErrors(page);
    await page.goto("/library");
    await expect(page.getByRole("link", { name: /mitigate/ }).first()).toBeVisible();
    await page.goto("/learn");
    await page.getByRole("button", { name: /Start today's session/ }).click();
    await page.waitForURL(/\/session\//);
    for (let i = 0; i < 5; i++) await page.getByRole("button", { name: /Got it — practise this word/ }).click();
    await expect(page.getByRole("button", { name: /Show answer/ })).toBeVisible();
    await page.keyboard.press("Space");
    await expect(page.getByRole("group", { name: "How well did you remember?" })).toBeVisible();
    await page.keyboard.press("3");
    await expect(page.getByText(/^6\/\d+ ·/)).toBeVisible();
    const status = await page.request.get("/api/ai/status");
    expect((await status.json()).enabled).toBe(false);
    check();
  });
});
