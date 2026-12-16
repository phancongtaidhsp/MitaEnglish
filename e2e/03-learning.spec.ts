import { expect, test } from "@playwright/test";
import { apiJson, failOnPageErrors, introduce, readyUnlearned, rid } from "./helpers";

test.describe.serial("learning", () => {
  test("daily learning session: introduce, recall and recover after refresh", async ({ page }) => {
    const check = failOnPageErrors(page);
    await page.goto("/learn");
    await page.getByRole("button", { name: /Start today's session/ }).click();
    await page.waitForURL(/\/session\//);
    await expect(page.getByText("New vocabulary · group 1")).toBeVisible();
    const firstWord = await page.getByRole("article").getByRole("heading", { level: 2 }).innerText();
    await page.getByRole("button", { name: /Got it — practise this word/ }).click();
    await expect(page.getByRole("article").getByRole("heading", { level: 2 })).not.toHaveText(firstWord);
    const secondWord = await page.getByRole("article").getByRole("heading", { level: 2 }).innerText();

    // Learning-screen actions: practise more (extra exercise) and look back at the previous word.
    await page.getByRole("button", { name: "Practise more" }).click();
    await expect(page.getByRole("button", { name: "Extra practice added" })).toBeDisabled();
    await page.getByRole("button", { name: /Previous words \(1\)/ }).click();
    await expect(page.getByRole("dialog").getByRole("heading", { level: 2, name: firstWord, exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("alertdialog")).toBeHidden(); // Escape closed the dialog only, not "leave session"

    // Session recovery after a full reload.
    await page.reload();
    await expect(page.getByRole("article").getByRole("heading", { level: 2 })).toHaveText(secondWord);
    await expect(page.getByText(/^1\/\d+ ·/)).toBeVisible();

    // Mark one word as already known, then continue through the group.
    await page.getByRole("button", { name: "I already know this" }).click();
    for (let i = 0; i < 3; i++) await page.getByRole("button", { name: /Got it — practise this word/ }).click();

    // Immediate recall: recognition flashcard with interval previews.
    await expect(page.getByText("Immediate recall", { exact: false }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /Show answer/ })).toBeVisible();
    await page.keyboard.press("Space");
    await expect(page.getByRole("group", { name: "How well did you remember?" })).toBeVisible();
    await page.keyboard.press("3");

    // Pause & leave, then resume from the dashboard.
    await page.getByRole("button", { name: "Leave session" }).click();
    await page.getByRole("button", { name: "Pause & leave" }).click();
    await page.waitForURL("/");
    await expect(page.getByRole("link", { name: /Resume session/ }).first()).toBeVisible();
    check();
  });

  test("flashcard review supports all four ratings and undo", async ({ page, request }) => {
    const check = failOnPageErrors(page);
    const words = await readyUnlearned(request, 4);
    await introduce(
      request,
      words.map((w) => w.id),
    );
    await page.goto("/review/session");
    for (const [key, label] of [
      ["1", "Again"],
      ["2", "Hard"],
      ["3", "Good"],
      ["4", "Easy"],
    ] as const) {
      await expect(page.getByRole("button", { name: /Show answer/ })).toBeVisible();
      await page.keyboard.press("Space");
      const group = page.getByRole("group", { name: "How well did you remember?" });
      await expect(group.getByRole("button", { name: new RegExp(label) })).toBeVisible();
      await page.keyboard.press(key);
      await expect(page.getByText(/\d+ done/)).toBeVisible();
    }
    await expect(page.getByText(/^4 done/)).toBeVisible();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.getByText("Last review undone")).toBeVisible();
    await expect(page.getByText(/^3 done/)).toBeVisible();
    check();
  });

  test("practice session gives incorrect-answer feedback", async ({ page, request }) => {
    const check = failOnPageErrors(page);
    const s = await apiJson<{ id: string }>(request, "POST", "/api/sessions", {
      type: "PRACTICE",
      types: ["RECALL_WORD"],
      source: "recent",
      count: 2,
    });
    await page.goto(`/session/${s.id}`);
    await page.getByLabel("Your answer").fill("zzzz");
    await page.getByRole("button", { name: /Check/ }).click();
    await expect(page.getByText("Not quite")).toBeVisible();
    await expect(page.getByText("Correct answer:")).toBeVisible();
    await page.getByRole("button", { name: /Continue/ }).click();
    await expect(page.getByLabel("Your answer")).toBeEmpty();
    check();
  });

  test("weak vocabulary is detected and can be practised", async ({ page, request }) => {
    const check = failOnPageErrors(page);
    const list = await apiJson<{ items: { id: string; headword: string }[] }>(
      request,
      "GET",
      // pageSize below 6 is invalid and would silently drop every filter.
      "/api/vocabulary?learningStatus=LEARNING&pageSize=6&sort=headword&order=asc",
    );
    const target = list.items[0]!;
    const detail = await apiJson<{ learning: { cards: { id: string }[] } }>(request, "GET", `/api/vocabulary/${target.id}`);
    for (let i = 0; i < 5; i++)
      await apiJson(request, "POST", "/api/review", { cardId: detail.learning.cards[0]!.id, rating: 1, clientRequestId: rid("weak") });
    await page.goto("/weak");
    await expect(page.getByRole("link", { name: target.headword }).first()).toBeVisible();
    await page.getByRole("button", { name: "Practise all weak words" }).click();
    await page.waitForURL(/\/session\//);
    await expect(page.getByText("Weak words", { exact: true })).toBeVisible();
    check();
  });

  test("statistics reflect real activity", async ({ page }) => {
    const check = failOnPageErrors(page);
    await page.goto("/stats?range=7d");
    const tile = page.getByText("Review accuracy (observed)").locator("..").locator("..");
    await expect(tile).toContainText(/[1-9]\d* reviews/);
    await expect(page.getByText("Estimated retention (FSRS model)")).toBeVisible();
    await page.getByRole("button", { name: "All time" }).click();
    await expect(page).toHaveURL(/range=all/);
    check();
  });
});
