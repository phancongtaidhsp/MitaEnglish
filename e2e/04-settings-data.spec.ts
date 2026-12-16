import { expect, test } from "@playwright/test";
import { failOnPageErrors } from "./helpers";

test.describe("settings & data", () => {
  test("settings changes persist", async ({ page }) => {
    const check = failOnPageErrors(page);
    await page.goto("/settings");
    const goals = page.locator("#goals");
    const input = goals.locator("input[type=number]").first();
    await input.fill("12");
    await goals.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Settings saved")).toBeVisible();
    await page.reload();
    await expect(page.locator("#goals input[type=number]").first()).toHaveValue("12");
    check();
  });

  test("backup download and merge restore", async ({ page, request }) => {
    const check = failOnPageErrors(page);
    const res = await request.get("/api/backup");
    expect(res.ok()).toBeTruthy();
    const body = await res.text();
    expect(body).not.toMatch(/OPENAI_API_KEY|\bsk-(proj-)?[A-Za-z0-9]{20,}/);
    const backup = JSON.parse(body) as { format: string; tables: Record<string, unknown[]> };
    expect(backup.format).toBe("vocabflow-backup");
    expect(backup.tables.vocabulary!.length).toBeGreaterThanOrEqual(100);

    await page.goto("/settings#data");
    await page
      .locator("#data input[type=file]")
      .setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(body) });
    await expect(page.getByText(/entries already exist/)).toBeVisible();
    await page.getByRole("button", { name: "Merge backup…" }).click();
    await page.getByRole("button", { name: "Merge", exact: true }).click();
    await expect(page.getByText("Backup restored")).toBeVisible({ timeout: 30_000 });
    check();
  });

  test("dark mode", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Change theme" }).first().click();
    await page.getByRole("menuitemradio", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await page.reload();
    await expect(page.locator("html")).toHaveClass(/dark/);
  });

  test("mobile layout uses bottom navigation", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await expect(page.getByRole("navigation", { name: "Mobile" })).toBeVisible();
    await expect(page.getByRole("complementary")).toBeHidden();
    await page.waitForLoadState("networkidle");
    const overflow = await page.evaluate(() => {
      const offenders: string[] = [];
      document.querySelectorAll("body *").forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.right > window.innerWidth + 1 && r.width > 0)
          offenders.push(`${el.tagName}.${String((el as HTMLElement).className).slice(0, 60)} w=${Math.round(r.width)}`);
      });
      return { width: document.documentElement.scrollWidth, offenders: offenders.slice(0, 8) };
    });
    expect(overflow.width, overflow.offenders.join("\n")).toBeLessThanOrEqual(390);
    await page.getByRole("navigation", { name: "Mobile" }).getByRole("link", { name: "Library" }).click();
    await expect(page.getByRole("heading", { name: "Vocabulary Library" })).toBeVisible();
    await page.getByRole("button", { name: "More" }).click();
    await expect(page.getByRole("dialog").getByRole("link", { name: "Settings" })).toBeVisible();
  });
});
