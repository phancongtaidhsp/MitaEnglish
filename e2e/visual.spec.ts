import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { apiJson } from "./helpers";

/**
 * Visual verification: captures major pages at the required viewports in light
 * and dark mode into docs/screenshots, and asserts there is no horizontal overflow.
 */
const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "laptop", width: 1280, height: 800 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "mobile", width: 390, height: 844 },
];
const OUT = path.resolve(process.cwd(), "docs/screenshots");

test.describe.configure({ mode: "serial" });

test("capture major pages", async ({ page, request }) => {
  test.setTimeout(300_000);
  fs.mkdirSync(OUT, { recursive: true });
  const list = await apiJson<{ items: { id: string; headword: string }[] }>(request, "GET", "/api/vocabulary?q=mitigate");
  const mitigate = list.items.find((i) => i.headword === "mitigate")!.id;
  const session = await apiJson<{ id: string }>(request, "POST", "/api/sessions", {
    type: "PRACTICE",
    types: ["FILL_BLANK"],
    source: "all",
    count: 3,
  });
  const pages = [
    ["dashboard", "/"],
    ["learn", "/learn"],
    ["review", "/review"],
    ["practice", "/practice"],
    ["library", "/library"],
    ["vocabulary-detail", `/library/${mitigate}`],
    ["session-exercise", `/session/${session.id}`],
    ["tutor", "/tutor"],
    ["roadmap", "/roadmap"],
    ["stats", "/stats"],
    ["settings", "/settings"],
    ["import", "/import"],
  ] as const;

  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
    for (const vp of VIEWPORTS) {
      if (theme === "dark" && vp.name !== "desktop" && vp.name !== "mobile") continue;
      await page.setViewportSize({ width: vp.width, height: vp.height });
      for (const [name, url] of pages) {
        await page.goto(url);
        await page.waitForLoadState("networkidle");
        await page.waitForTimeout(250);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, `${name} @${vp.name} ${theme} has horizontal overflow`).toBeLessThanOrEqual(1);
        await page.screenshot({ path: path.join(OUT, `${name}-${vp.name}-${theme}.png`), fullPage: vp.name === "desktop" });
      }
    }
  }
});
