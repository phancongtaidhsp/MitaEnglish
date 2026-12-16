import { expect, test } from "@playwright/test";
import { failOnPageErrors, introduce, readyUnlearned } from "./helpers";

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
    // Make sure this user has learning data of their own, even when this file runs alone.
    await introduce(
      request,
      (await readyUnlearned(request, 1)).map((w) => w.id),
    );
    const res = await request.get("/api/backup");
    expect(res.ok()).toBeTruthy();
    const body = await res.text();
    expect(body).not.toMatch(/OPENAI_API_KEY|\bsk-(proj-)?[A-Za-z0-9]{20,}/);
    const backup = JSON.parse(body) as { format: string; tables: Record<string, unknown[]> };
    expect(backup.format).toBe("vocabflow-backup");
    // A backup holds only this user's data: their progress and cards on the shared seeded words,
    // but not the shared library entries themselves (the admin has no private words here).
    expect(backup.tables.vocabulary).toEqual([]);
    expect(backup.tables.vocabularyProgress!.length).toBeGreaterThanOrEqual(1);
    expect(backup.tables.flashcard!.length).toBeGreaterThanOrEqual(1);

    await page.goto("/settings#data");
    await page
      .locator("#data input[type=file]")
      .setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(body) });
    await expect(page.getByText(/already exist/)).toBeVisible();
    await page.getByRole("button", { name: "Merge backup…" }).click();
    await page.getByRole("button", { name: "Merge", exact: true }).click();
    await expect(page.getByText("Backup restored")).toBeVisible({ timeout: 30_000 });
    check();
  });

  test("replace restore brings back the exact backed-up state", async ({ page, request }) => {
    const check = failOnPageErrors(page);
    const list = await (await request.get("/api/vocabulary?q=encounter&pageSize=10")).json();
    const id = (list.items as { id: string; headword: string }[]).find((i) => i.headword === "encounter")!.id;
    // State A: favourite. Back it up, then change to state B (not favourite).
    await request.post(`/api/vocabulary/${id}/actions`, { data: { action: "favorite", value: true } });
    const body = await (await request.get("/api/backup")).text();
    await request.post(`/api/vocabulary/${id}/actions`, { data: { action: "favorite", value: false } });

    await page.goto("/settings#data");
    await page
      .locator("#data input[type=file]")
      .setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(body) });
    await expect(page.getByText(/already exist/)).toBeVisible();
    await page.getByText("Replace — delete your own learning data").click();
    await page.getByRole("button", { name: "Replace my data…" }).click();
    await expect(page.getByRole("alertdialog")).toContainText("Shared library words and other people's data are not touched");
    await expect(page.getByRole("alertdialog")).toContainText("A safety backup of your current data is written first");
    await page.getByRole("button", { name: "Replace data", exact: true }).click();
    await expect(page.getByText("Backup restored")).toBeVisible({ timeout: 30_000 });

    const after = await (await request.get(`/api/vocabulary/${id}`)).json();
    expect(after.view.isFavorite).toBe(true);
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
