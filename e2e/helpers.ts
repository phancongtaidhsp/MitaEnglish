import { expect, type APIRequestContext, type Page } from "@playwright/test";

let n = 0;
export const rid = (p = "e2e") => `${p}-${Date.now()}-${++n}-${Math.random().toString(36).slice(2, 8)}`;

export async function apiJson<T>(
  request: APIRequestContext,
  method: "GET" | "POST" | "PUT" | "PATCH",
  url: string,
  data?: unknown,
): Promise<T> {
  const res = await request.fetch(url, { method, data, headers: { "Content-Type": "application/json" } });
  expect(res.ok(), `${method} ${url} → ${res.status()} ${await res.text().catch(() => "")}`).toBeTruthy();
  return (await res.json()) as T;
}

interface LibraryItem {
  id: string;
  headword: string;
  learningStatus: string;
  contentStatus: string;
}

export async function readyUnlearned(request: APIRequestContext, count: number): Promise<LibraryItem[]> {
  const r = await apiJson<{ items: LibraryItem[] }>(
    request,
    "GET",
    `/api/vocabulary?learningStatus=NEW&contentStatus=READY&pageSize=50&sort=headword&order=asc`,
  );
  return r.items.slice(0, count);
}

export async function introduce(request: APIRequestContext, ids: string[]) {
  for (const id of ids) await apiJson(request, "POST", `/api/vocabulary/${id}/actions`, { action: "introduce" });
}

/** Fail the test on uncaught page errors (React crashes, hydration errors). */
export function failOnPageErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return () => expect(errors, `page errors: ${errors.join("\n")}`).toEqual([]);
}
