import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { createSession } from "@/server/auth/session";
import { createBackup, listSafetyBackups, TABLES } from "@/server/backup/service";
import {
  authedRequest,
  createTestUser,
  exportedMethods,
  routeFiles,
  routeModule,
  routePattern,
  seedTestData,
  TEST_ORIGIN,
} from "./helpers";
import { buildFixture, buildIntruder, MANIFEST, MARKERS, type Fixture, type IsolationCase } from "./isolation.manifest";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;

// ───────────────────────── Snapshot of one user's rows ─────────────────────────

type Where = (userId: string) => unknown;
const byUser: Where = (userId) => ({ userId });
const ownVocab: Where = (userId) => ({ vocabulary: { ownerId: userId } });
const ownSense: Where = (userId) => ({ sense: { vocabulary: { ownerId: userId } } });

/** Every table holding rows of one user, with the filter that selects that user's rows. */
const PER_USER: Record<string, Where> = {
  user: (userId) => ({ id: userId }),
  authSession: byUser,
  oAuthAccount: byUser,
  userProfile: byUser,
  setting: byUser,
  userCategoryPref: byUser,
  tag: (userId) => ({ ownerScope: userId }),
  collection: byUser,
  vocabulary: (userId) => ({ ownerId: userId }),
  pronunciation: ownVocab,
  vocabularySense: ownVocab,
  exampleSentence: ownSense,
  synonym: ownSense,
  antonym: ownSense,
  collocation: ownSense,
  wordFamily: ownVocab,
  usageNote: ownVocab,
  vocabularyTag: (userId) => ({ OR: [{ vocabulary: { ownerId: userId } }, { tag: { ownerScope: userId } }] }),
  collectionItem: (userId) => ({ collection: { userId } }),
  vocabularyProgress: byUser,
  flashcard: byUser,
  reviewLog: byUser,
  exercise: byUser,
  exerciseAttempt: byUser,
  learningSession: byUser,
  learningSessionItem: (userId) => ({ session: { userId } }),
  dailyProgress: byUser,
  xpEvent: byUser,
  userAchievement: byUser,
  aIConversation: byUser,
  aIMessage: (userId) => ({ conversation: { userId } }),
  aIResponseCache: byUser,
  aIUsageLog: byUser,
  importJob: byUser,
  importJobItem: (userId) => ({ job: { userId } }),
};
/** Reference data shared by everyone (no per-user rows). */
const GLOBAL_TABLES = new Set(["roadmapCategory", "topic", "achievement"]);

type Delegate = { findMany: (args: { where: unknown }) => Promise<Record<string, unknown>[]> };
const stamp = (row: Record<string, unknown>) => {
  const t = row.updatedAt ?? row.createdAt;
  return t instanceof Date ? t.getTime() : null;
};

/** Per-user table: row count, max(updatedAt or createdAt), and a digest of every row's content. */
async function snapshotOf(userId: string) {
  const tables: Record<string, { count: number; latest: number | null; digest: string }> = {};
  for (const [name, where] of Object.entries(PER_USER)) {
    const rows = await (prisma as unknown as Record<string, Delegate>)[name]!.findMany({ where: where(userId) });
    const stamps = rows.map(stamp).filter((t): t is number => t !== null);
    const digest = createHash("sha256")
      .update(JSON.stringify(rows.map((r) => JSON.stringify(r)).sort()))
      .digest("hex");
    tables[name] = { count: rows.length, latest: stamps.length ? Math.max(...stamps) : null, digest };
  }
  return { tables, safetyBackups: listSafetyBackups(userId) };
}

// ───────────────────────── Calling a manifest case ─────────────────────────

const label = (c: IsolationCase) => `${c.method} ${c.route}${c.note ? ` (${c.note})` : ""}`;

function anonymousRequest(method: string, url: string, body?: unknown) {
  return new NextRequest(`${TEST_ORIGIN}${url}`, {
    method,
    headers: {
      origin: TEST_ORIGIN,
      host: new URL(TEST_ORIGIN).host,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function call(c: IsolationCase, token: string | null, fx: Fixture): Promise<Response> {
  const params = c.params?.(fx) ?? {};
  let url = c.route.replace(/\[(\w+)\]/g, (_, k: string) => encodeURIComponent(params[k] ?? "missing"));
  const query = typeof c.query === "function" ? c.query(fx) : c.query;
  if (query) url += `?${query}`;
  const body = c.body?.(fx);
  const handler = (await routeModule(c.route))[c.method];
  if (!handler) throw new Error(`${label(c)}: no such handler`);
  const req = token ? authedRequest({ token }, c.method, url, body) : anonymousRequest(c.method, url, body);
  return handler(req, { params: Promise.resolve(params) });
}

// ───────────────────────── Suite ─────────────────────────

let a: TestUser;
let b: TestUser;
let fx: Fixture;

/** A fresh session of B for every call, so sign-out or a password change by B cannot affect later cases. */
async function bToken() {
  return (await createSession(b.id, "vitest-b")).token;
}

beforeAll(async () => {
  await seedTestData(8);
  a = await createTestUser({ email: "alice@example.com", aiAccess: true });
  b = await createTestUser({ email: "bob@example.com", aiAccess: true });
  fx = { ...(await buildFixture(a)), intruder: await buildIntruder(b) };
});

describe("isolation manifest", () => {
  it("covers every exported handler of every route file, and nothing else", async () => {
    const found: string[] = [];
    for (const file of routeFiles()) for (const m of await exportedMethods(file)) found.push(`${m} ${routePattern(file)}`);
    expect(found.length).toBeGreaterThanOrEqual(56);
    expect([...new Set(MANIFEST.map((c) => `${c.method} ${c.route}`))].sort()).toEqual(found.sort());
  });

  it("snapshots every per-user table", () => {
    const perUserBackupTables = TABLES.map((t) => t.name).filter((n) => !GLOBAL_TABLES.has(n));
    expect(Object.keys(PER_USER)).toEqual(expect.arrayContaining(perUserBackupTables));
  });

  it("fixture: A's own lists show every marker (so B's checks are meaningful)", async () => {
    const seen: string[] = [];
    for (const c of MANIFEST.filter((x) => x.kind === "own-list" && x.method === "GET")) {
      const res = await call(c, a.token, fx);
      expect(res.status, label(c)).toBeLessThan(400);
      seen.push(await res.text());
    }
    const all = seen.join("\n");
    for (const m of fx.markers) expect(all, m).toContain(m);
  });
});

describe("user B against user A's data", () => {
  it.each(MANIFEST.filter((c) => c.kind === "by-id").map((c) => [label(c), c] as const))(
    "B → A's id: %s is 404 (or 403) and A is unchanged",
    async (_name, c) => {
      const before = await snapshotOf(a.id);
      const res = await call(c, await bToken(), fx);
      const text = await res.text();
      expect([403, 404], text).toContain(res.status);
      for (const m of fx.markers) expect(text).not.toContain(m);
      expect(await snapshotOf(a.id)).toEqual(before);
    },
  );

  it.each(MANIFEST.filter((c) => c.kind === "own-list").map((c) => [label(c), c] as const))(
    "B's %s never contains A's markers or ids, and A is unchanged",
    async (_name, c) => {
      const before = await snapshotOf(a.id);
      const res = await call(c, await bToken(), fx);
      const text = await res.text();
      expect(res.status, text).toBeLessThan(500);
      for (const m of [...fx.markers, ...fx.ids]) expect(text).not.toContain(m);
      expect(await snapshotOf(a.id)).toEqual(before);
    },
  );

  it.each(MANIFEST.filter((c) => c.kind === "admin").map((c) => [label(c), c] as const))("USER → 403: %s", async (_name, c) => {
    const before = await snapshotOf(a.id);
    expect((await call(c, await bToken(), fx)).status).toBe(403);
    expect(await snapshotOf(a.id)).toEqual(before);
  });

  it.each(MANIFEST.filter((c) => c.kind !== "public").map((c) => [label(c), c] as const))("no cookie → 401: %s", async (_name, c) => {
    const before = await snapshotOf(a.id);
    expect((await call(c, null, fx)).status).toBe(401);
    expect(await snapshotOf(a.id)).toEqual(before);
  });
});

// These two give B copies of A's content, so they run last.
describe("B reusing A's content", () => {
  it("A's private headword is free for B: quick-add creates B's own entry, never A's id", async () => {
    const quickAdd = MANIFEST.find((c) => c.route === "/api/vocabulary/quick-add")!;
    const before = await snapshotOf(a.id);
    const res = await call({ ...quickAdd, body: () => ({ headword: MARKERS.headword }) }, await bToken(), fx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string; existed: boolean };
    expect(body.existed).toBe(false);
    expect(body.id).not.toBe(fx.privateId);
    expect((await prisma.vocabulary.findUniqueOrThrow({ where: { id: body.id } })).ownerId).toBe(b.id);
    expect(await snapshotOf(a.id)).toEqual(before);
  });

  it("B restoring a copy of A's backup file (merge, then replace) never touches A's rows", async () => {
    const backup = await createBackup(a.id);
    const restore = MANIFEST.find((c) => c.method === "POST" && c.route === "/api/backup")!;
    for (const mode of ["merge", "replace"] as const) {
      const before = await snapshotOf(a.id);
      const res = await call({ ...restore, body: () => ({ action: "restore", data: backup, mode, confirm: true }) }, await bToken(), fx);
      expect(res.status, await res.clone().text()).toBeLessThan(500);
      expect(await snapshotOf(a.id)).toEqual(before);
    }
  });
});
