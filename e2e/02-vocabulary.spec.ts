import { expect, test } from "@playwright/test";
import { apiJson, failOnPageErrors } from "./helpers";

test.describe("vocabulary", () => {
  test("detail screen shows all mandatory information", async ({ page, request }) => {
    const check = failOnPageErrors(page);
    const list = await apiJson<{ items: { id: string; headword: string }[] }>(request, "GET", "/api/vocabulary?q=mitigate");
    const id = list.items.find((i) => i.headword === "mitigate")!.id;
    await page.goto(`/library/${id}`);
    const article = page.getByRole("article");
    await expect(article.getByRole("heading", { name: "mitigate", level: 2 })).toBeVisible();
    await expect(article.getByText("/ˈmɪt.ɪ.ɡeɪt/")).toBeVisible();
    await expect(article.getByText("/ˈmɪt̬.ə.ɡeɪt/")).toBeVisible();
    await expect(article.getByText("— Động từ").first()).toBeVisible();
    await expect(article.getByText("Giảm thiểu, làm giảm mức độ nghiêm trọng", { exact: false })).toBeVisible();
    await expect(article.getByText("To make something bad less harmful", { exact: false })).toBeVisible();
    for (const section of [
      "Synonyms",
      "Collocations",
      "Workplace examples",
      "IELTS Speaking",
      "IELTS Writing Task 2",
      "More about this word",
    ]) {
      await expect(article.getByRole("heading", { name: new RegExp(section) })).toBeVisible();
    }
    // Translations are independently toggleable.
    const toggle = article.getByRole("button", { name: "Show Vietnamese translation" }).first();
    await toggle.click();
    await expect(article.getByRole("button", { name: "Hide Vietnamese translation" }).first()).toBeVisible();
    // Clickable synonym with details.
    await article.getByRole("button", { name: /^reduce/ }).click();
    await expect(page.getByText("A general word for making something smaller", { exact: false }).last()).toBeVisible();
    check();
  });

  test("creates a draft entry and edits it", async ({ page }) => {
    const check = failOnPageErrors(page);
    await page.goto("/library/new");
    await page.getByLabel("Word or phrase *").fill("serendipity");
    await page.getByLabel("Topic *").fill("Everyday luck");
    await page.getByRole("button", { name: "Save as draft" }).click();
    await page.waitForURL(/\/library\/(?!new)[a-z0-9]+$/);
    await expect(page.getByRole("heading", { name: "serendipity", level: 2 })).toBeVisible();
    await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("British IPA is missing")).toBeVisible();

    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Edit entry" }).click();
    await page.getByLabel("Memory tip (Vietnamese)").fill("Serendipity = tình cờ may mắn");
    await page.getByLabel("British IPA *").fill("/ˌser.ənˈdɪp.ə.ti/");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/library\/[a-z0-9]+$/);
    await expect(page.getByText("Edited by you")).toBeVisible();
    await expect(page.locator("dd", { hasText: "Memory tip" })).toBeVisible();
    await expect(page.getByText("British IPA is missing")).toHaveCount(0);
    check();
  });

  test("library search, filters and grid view work", async ({ page }) => {
    await page.goto("/library");
    await page.getByLabel("Search vocabulary").fill("deadline");
    await expect(page.getByRole("link", { name: /meet a deadline/ }).first()).toBeVisible();
    await page.getByRole("button", { name: "Grid view" }).click();
    await expect(page).toHaveURL(/view=grid/);
    await page.getByRole("button", { name: /Filters/ }).click();
    await page.getByRole("button", { name: "C1", exact: true }).click();
    await expect(page).toHaveURL(/cefr=C1/);
  });

  test("imports a word list without AI as drafts", async ({ page }) => {
    const check = failOnPageErrors(page);
    await page.goto("/import");
    await page.getByLabel("Import input").fill("resilient\nleverage\nmitigate");
    const aiSwitch = page.getByRole("switch", { name: "Generate complete entries" });
    if ((await aiSwitch.getAttribute("aria-checked")) === "true") await aiSwitch.click();
    await page.getByRole("button", { name: "Create preview" }).click();
    // "mitigate" is a seeded word, which lives in the shared library.
    await expect(page.getByText("already in the shared library")).toBeVisible();
    await expect(page.getByText(/3\/3 processed/)).toBeVisible({ timeout: 20_000 });
    await page.getByRole("radio", { name: "Skip existing" }).click();
    await page.getByRole("button", { name: "Save selected" }).click();
    await expect(page.getByText(/Saved: 2 new, 0 merged, 1 skipped/)).toBeVisible();
    check();
  });

  test("imports with (mocked) AI after explicit privacy confirmation", async ({ page }) => {
    await page.goto("/import");
    await page.getByRole("tab", { name: "Text / article" }).click();
    await page.getByLabel("Import input").fill("Our team needs to streamline onboarding and consolidate documentation.");
    await expect(page.getByText("This text will be sent to an external AI provider")).toBeVisible();
    const button = page.getByRole("button", { name: /Extract & generate preview/ });
    await expect(button).toBeDisabled();
    await page.getByText("I reviewed this text and confirm it may be sent.").click();
    await button.click();
    await expect(page.getByText(/processed/)).toBeVisible();
    await expect(page.getByText(/complete/).first()).toBeVisible({ timeout: 30_000 });
  });
});
