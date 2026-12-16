import { expect, test } from "@playwright/test";
import { failOnPageErrors } from "./helpers";

test.describe("first application launch", () => {
  test("dashboard shows a personalised overview with meaningful empty states", async ({ page }) => {
    const check = failOnPageErrors(page);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/Good (morning|afternoon|evening|night), Learner/);
    await expect(page.getByRole("link", { name: /Continue Learning/ })).toBeVisible();
    await expect(page.getByText("Recommended next")).toBeVisible();
    await expect(page.getByText("Total vocabulary")).toBeVisible();
    await expect(page.getByText("Estimated memory retention (model)")).toBeVisible();
    await expect(page.getByText(/Needs at least 10 cards/)).toBeVisible();
    await expect(page.getByText("No activity this week yet", { exact: false })).toBeVisible();
    check();
  });

  test("every main navigation page renders", async ({ page }) => {
    const check = failOnPageErrors(page);
    const pages: [string, RegExp][] = [
      ["Today's Learning", /Today's Learning/],
      ["Review", /^Review$/],
      ["Practice", /Practice Center/],
      ["Vocabulary Library", /Vocabulary Library/],
      ["AI Tutor", /AI Tutor/],
      ["Learning Roadmap", /Learning Roadmap/],
      ["Statistics", /Statistics/],
      ["Settings", /Settings/],
    ];
    await page.goto("/");
    for (const [link, heading] of pages) {
      await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: link }).click();
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    }
    check();
  });
});
