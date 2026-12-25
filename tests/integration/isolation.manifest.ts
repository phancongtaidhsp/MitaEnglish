import path from "node:path";
import { prisma } from "@/server/db";
import type { AuthUser } from "@/server/auth/types";
import { createSession, listUserSessions } from "@/server/auth/session";
import { generateQuizFromText, generateReadingExercise } from "@/server/ai/services";
import { generateConversationQuiz, saveTutorExample, sendTutorMessage } from "@/server/ai/tutor";
import { createBackup, writeSafetyBackup } from "@/server/backup/service";
import { createImportJob } from "@/server/import/service";
import { createLearningPath } from "@/server/roadmap/paths";
import { startDailySession } from "@/server/session/service";
import { getProfile, updateProfile } from "@/server/settings/service";
import { introduceVocabulary, submitReview } from "@/server/srs/review-service";
import { createCollection } from "@/server/vocabulary/collections";
import { bulkUpdateVocabulary, saveVocabulary, setFavorite, setPersonalNotes } from "@/server/vocabulary/repository";
import { draftDocument, parseVocabularyDocument } from "@/lib/vocabulary/schema";
import { ROADMAP_CATEGORIES } from "@/lib/vocabulary/constants";
import { requestId, vocabId } from "./helpers";

/**
 * Route-by-route data isolation manifest (Task 13). Every exported handler of every
 * `src/app/api/**\/route.ts` has at least one case; `isolation.test.ts` fails when a route is added
 * without one. Kinds:
 * - `public`: works without a session (sign-in flow, sign-out, `/api/auth/me` GET, health); called
 *   with B's session it must not leak A's markers or change A's rows either;
 * - `admin`: `adminRoute` — 403 for a USER, 401 without a session;
 * - `own-list`: answers with (or acts on) the caller's own data only — B's response never contains
 *   A's markers or ids, and A's rows stay unchanged;
 * - `by-id`: takes an id that belongs to A (in the path or the body) — B gets 404 (403 tolerated)
 *   and A's rows stay unchanged.
 * Several cases may share one handler (`note` tells them apart).
 */

export type IsolationMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type IsolationKind = "public" | "admin" | "own-list" | "by-id";

export interface IsolationCase {
  route: string;
  method: IsolationMethod;
  kind: IsolationKind;
  note?: string;
  params?: (fx: Fixture) => Record<string, string>;
  body?: (fx: Fixture) => unknown;
  query?: string | ((fx: Fixture) => string);
  /** by-id only: the exact status expected (403 for a USER changing visible shared content); default 403 or 404. */
  status?: number;
}

/** A's data (the victim), plus a few of B's own rows for mixed-owner cases (B's container, A's child id). */
export interface Fixture {
  sharedId: string;
  privateId: string;
  cardId: string;
  reviewLogId: string;
  sessionId: string;
  sessionItemId: string;
  collectionId: string;
  pathId: string;
  conversationId: string;
  quizExerciseIds: string[];
  readingExerciseId: string;
  importJobId: string;
  importItemIds: string[];
  authSessionHandle: string;
  safetyBackupFile: string;
  /** Unique strings planted in A's data; no B response may contain them. */
  markers: string[];
  /** A's row ids; no `own-list` response of B may contain them. */
  ids: string[];
  intruder: {
    sessionId: string;
    importJobId: string;
    backup: unknown;
    profile: unknown;
  };
}

export const MARKERS = {
  headword: "zz-a-private",
  note: "zz-a-note",
  tag: "zz-a-tag",
  collection: "zz-a-collection",
  path: "zz-a-path",
  conversation: "zz-a-conversation",
  quiz: "zz-a-quiz",
  importJob: "zz-a-import",
  device: "zz-a-device",
  backup: "zz-a-backup",
  profile: "zz-a-profile",
} as const;

/** Gives A one of everything (requires seeded shared vocabulary and `a.aiAccess` with the mock provider). */
export async function buildFixture(a: AuthUser): Promise<Omit<Fixture, "intruder">> {
  const sharedId = await vocabId("mitigate");

  // A private word (with a sense, so a tutor example can be attached) and a private tag.
  const doc = parseVocabularyDocument({
    headword: MARKERS.headword,
    senses: [{ partOfSpeech: "NOUN", meaningVi: "từ riêng của A", definitionEn: "a private test entry of user A" }],
  });
  const privateId = (await saveVocabulary(a, doc, { source: "MANUAL" })).id;
  await saveTutorExample(a, { vocabularyId: privateId, en: `The ${MARKERS.headword} works well.`, vi: "Nó hoạt động tốt." });
  await bulkUpdateVocabulary(a, { ids: [privateId], addTags: [MARKERS.tag] });

  // Favourite and note on a shared word; a collection holding both words.
  await setFavorite(a.id, sharedId, true);
  await setPersonalNotes(a.id, sharedId, `${MARKERS.note}: remember this`);
  await createCollection(a.id, { name: MARKERS.collection, description: "A's list" });
  await bulkUpdateVocabulary(a, { ids: [privateId, sharedId], addToCollection: MARKERS.collection });
  const collectionId = (await prisma.collection.findFirstOrThrow({ where: { userId: a.id, name: MARKERS.collection } })).id;

  // Profile, learning path.
  await updateProfile(a.id, { ...(await getProfile(a.id)), displayName: MARKERS.profile });
  const pathId = (await createLearningPath(a.id, { name: MARKERS.path, steps: [{ type: "category", value: ROADMAP_CATEGORIES[0] }] })).id;

  // Cards, a session and a review inside it.
  await introduceVocabulary(a.id, sharedId);
  const card = await prisma.flashcard.findFirstOrThrow({ where: { userId: a.id, vocabularyId: sharedId, kind: "RECOGNITION" } });
  const session = await startDailySession(a);
  const sessionItem = await prisma.learningSessionItem.findFirstOrThrow({ where: { sessionId: session.id }, orderBy: { order: "asc" } });
  const review = await submitReview(a.id, { cardId: card.id, rating: 3, clientRequestId: requestId("a-review"), sessionId: session.id });

  // Tutor conversation, a quiz from it (titled with a marker), an AI reading exercise.
  const tutor = await sendTutorMessage(a, { message: `${MARKERS.conversation} explain mitigate`, task: "free" });
  await generateConversationQuiz(a, tutor.conversationId, 3);
  await generateQuizFromText(a, `USER: ${MARKERS.quiz}`, 2);
  const quizRows = await prisma.exercise.findMany({ where: { userId: a.id, type: "AI_QUIZ" } });
  for (const row of quizRows)
    await prisma.exercise.update({ where: { id: row.id }, data: { payload: { ...(row.payload as object), quizTitle: MARKERS.quiz } } });
  const reading = await generateReadingExercise(a, [privateId, sharedId]);

  // Import job with items, a second sign-in session, a safety backup.
  const job = await createImportJob(a, { kind: "LIST", text: "zz-a-import-alpha\nzz-a-import-beta", title: MARKERS.importJob });
  await createSession(a.id, MARKERS.device);
  const authSessionHandle = (await listUserSessions(a.id, "")).find((s) => s.userAgent === MARKERS.device)!.id;
  const safetyBackupFile = path.basename(await writeSafetyBackup(a.id, MARKERS.backup));

  const fx = {
    sharedId,
    privateId,
    cardId: card.id,
    reviewLogId: review.reviewLogId,
    sessionId: session.id,
    sessionItemId: sessionItem.id,
    collectionId,
    pathId,
    conversationId: tutor.conversationId,
    quizExerciseIds: quizRows.map((r) => r.id),
    readingExerciseId: reading.id,
    importJobId: job.id,
    importItemIds: job.items.map((i) => i.id),
    authSessionHandle,
    safetyBackupFile,
    markers: Object.values(MARKERS),
  };
  return {
    ...fx,
    ids: [
      privateId,
      card.id,
      review.reviewLogId,
      session.id,
      sessionItem.id,
      collectionId,
      pathId,
      tutor.conversationId,
      ...fx.quizExerciseIds,
      reading.id,
      job.id,
      ...fx.importItemIds,
      authSessionHandle,
    ],
  };
}

/** B's own rows used by mixed-owner cases (B's session or job, A's item id). */
export async function buildIntruder(b: AuthUser): Promise<Fixture["intruder"]> {
  const session = await startDailySession(b);
  const job = await createImportJob(b, { kind: "LIST", text: "b-import-term", title: "B's import" });
  return {
    sessionId: session.id,
    importJobId: job.id,
    backup: await createBackup(b.id),
    profile: { ...(await getProfile(b.id)), displayName: "Bee" },
  };
}

const rid = () => requestId("iso");
const id = (fx: Fixture) => ({ id: fx.privateId });
const sessionAndItem = (fx: Fixture) => ({ id: fx.sessionId, itemId: fx.sessionItemId });

export const MANIFEST: IsolationCase[] = [
  // ── public ──
  { route: "/api/health", method: "GET", kind: "public" },
  { route: "/api/auth/login", method: "POST", kind: "public" },
  { route: "/api/auth/register", method: "POST", kind: "public" },
  { route: "/api/auth/me", method: "GET", kind: "public" },
  { route: "/api/auth/google", method: "GET", kind: "public" },
  { route: "/api/auth/google/callback", method: "GET", kind: "public" },
  // Public so a stale cookie can always be cleared; B signing out never touches A (checked below).
  { route: "/api/auth/logout", method: "POST", kind: "public", body: () => ({}) },
  // Email links (phase 2b): a link token, not a session, decides whose account is affected.
  { route: "/api/auth/forgot-password", method: "POST", kind: "public", body: () => ({ email: "nobody@example.com" }) },
  { route: "/api/auth/reset-password", method: "POST", kind: "public", body: () => ({ token: "not-a-real-token" }) },

  // ── admin ──
  { route: "/api/admin/settings", method: "GET", kind: "admin" },
  { route: "/api/admin/settings", method: "PUT", kind: "admin", body: () => ({ aiDailyBudgetUsd: 99 }) },
  { route: "/api/admin/users", method: "GET", kind: "admin" },
  {
    route: "/api/admin/users/[id]",
    method: "PATCH",
    kind: "admin",
    params: () => ({ id: "legacy-owner" }),
    body: () => ({ aiAccess: true }),
  },
  { route: "/api/admin/users/[id]", method: "DELETE", kind: "admin", params: () => ({ id: "legacy-owner" }) },
  { route: "/api/admin/users/[id]/password", method: "POST", kind: "admin", params: () => ({ id: "legacy-owner" }), body: () => ({}) },
  { route: "/api/ai/cache", method: "DELETE", kind: "admin" },

  // ── auth (signed-in) ──
  { route: "/api/auth/me", method: "PATCH", kind: "own-list", body: () => ({ name: "Bee" }) },
  {
    route: "/api/auth/password",
    method: "PUT",
    kind: "own-list",
    body: () => ({ current: "wrong-password-x", next: "another-password-1" }),
  },
  { route: "/api/auth/sessions", method: "GET", kind: "own-list" },
  { route: "/api/auth/verify-email/resend", method: "POST", kind: "own-list" },
  // Bound to the signed-in account: a link sent for another account is refused.
  { route: "/api/auth/verify-email", method: "POST", kind: "own-list", body: () => ({ token: "not-a-real-token" }) },
  // A wrong password: B's own account is never deleted by the suite, and A's data must not change.
  { route: "/api/account", method: "DELETE", kind: "own-list", body: () => ({ password: "wrong-password-x" }) },
  { route: "/api/auth/sessions/[id]", method: "DELETE", kind: "by-id", params: (fx) => ({ id: fx.authSessionHandle }) },

  // ── AI ──
  { route: "/api/ai/status", method: "GET", kind: "own-list" },
  { route: "/api/ai/recommend", method: "POST", kind: "own-list", body: () => ({}) },
  {
    route: "/api/ai/evaluate",
    method: "POST",
    kind: "own-list",
    body: () => ({ sentence: "We mitigate risk early.", target: "mitigate" }),
  },
  { route: "/api/ai/generate", method: "POST", kind: "own-list", body: () => ({ term: "b-fresh-term" }) },
  { route: "/api/ai/reading", method: "POST", kind: "by-id", body: (fx) => ({ vocabularyIds: [fx.privateId] }) },
  {
    route: "/api/ai/reading/answer",
    method: "POST",
    kind: "by-id",
    body: (fx) => ({ exerciseId: fx.readingExerciseId, questionIndex: 0, chosenIndex: 0, clientRequestId: rid() }),
  },

  // ── backup / export ──
  { route: "/api/backup", method: "GET", kind: "own-list" },
  { route: "/api/backup", method: "GET", kind: "own-list", note: "safety backup listing", query: "list=1" },
  {
    route: "/api/backup",
    method: "POST",
    kind: "own-list",
    note: "preview",
    body: (fx) => ({ action: "preview", data: fx.intruder.backup }),
  },
  { route: "/api/export", method: "GET", kind: "own-list", note: "json" },
  { route: "/api/export", method: "GET", kind: "own-list", note: "csv", query: "format=csv" },
  { route: "/api/export", method: "GET", kind: "own-list", note: "A's id requested", query: (fx) => `ids=${fx.privateId}` },

  // ── collections ──
  { route: "/api/collections", method: "GET", kind: "own-list" },
  { route: "/api/collections", method: "POST", kind: "own-list", body: () => ({ name: "b-collection" }) },
  {
    route: "/api/collections/[id]",
    method: "PATCH",
    kind: "by-id",
    params: (fx) => ({ id: fx.collectionId }),
    body: () => ({ name: "b-rename" }),
  },
  { route: "/api/collections/[id]", method: "DELETE", kind: "by-id", params: (fx) => ({ id: fx.collectionId }) },
  {
    route: "/api/collections/[id]/items",
    method: "DELETE",
    kind: "by-id",
    params: (fx) => ({ id: fx.collectionId }),
    body: (fx) => ({ vocabularyIds: [fx.privateId, fx.sharedId] }),
  },

  // ── import ──
  { route: "/api/import", method: "GET", kind: "own-list" },
  { route: "/api/import", method: "POST", kind: "own-list", body: () => ({ kind: "LIST", text: "b-new-term" }) },
  { route: "/api/import/[id]", method: "GET", kind: "by-id", params: (fx) => ({ id: fx.importJobId }) },
  ...(["process", "pause", "resume", "cancel"] as const).map((action): IsolationCase => ({
    route: "/api/import/[id]",
    method: "POST",
    kind: "by-id",
    note: action,
    params: (fx) => ({ id: fx.importJobId }),
    body: () => ({ action }),
  })),
  ...(["a-job", "b-job"] as const).flatMap((owner): IsolationCase[] => {
    const params = (fx: Fixture) => ({ id: owner === "a-job" ? fx.importJobId : fx.intruder.importJobId });
    return [
      {
        route: "/api/import/[id]",
        method: "POST",
        kind: "by-id",
        note: `retry (${owner}, A's item)`,
        params,
        body: (fx) => ({ action: "retry", itemId: fx.importItemIds[0] }),
      },
      {
        route: "/api/import/[id]",
        method: "POST",
        kind: "by-id",
        note: `update (${owner}, A's item)`,
        params,
        body: (fx) => ({ action: "update", itemId: fx.importItemIds[0], reject: true }),
      },
      {
        route: "/api/import/[id]",
        method: "POST",
        // On B's own job, item ids are a filter (ids outside the job are skipped, like non-GENERATED ones).
        kind: owner === "a-job" ? "by-id" : "own-list",
        note: `complete (${owner}, A's items)`,
        params,
        body: (fx) => ({ action: "complete", itemIds: fx.importItemIds, privacyConfirmed: true }),
      },
      {
        route: "/api/import/[id]",
        method: "POST",
        // On B's own job, item ids are a filter (ids outside the job are skipped, like non-GENERATED ones).
        kind: owner === "a-job" ? "by-id" : "own-list",
        note: `save (${owner}, A's items)`,
        params,
        body: (fx) => ({ action: "save", itemIds: fx.importItemIds, duplicates: "merge" }),
      },
    ];
  }),

  // ── learning: plan, profile, settings, stats, roadmap ──
  { route: "/api/plan", method: "GET", kind: "own-list" },
  { route: "/api/profile", method: "GET", kind: "own-list" },
  { route: "/api/profile", method: "PUT", kind: "own-list", body: (fx) => fx.intruder.profile },
  { route: "/api/settings", method: "GET", kind: "own-list" },
  { route: "/api/settings", method: "PUT", kind: "own-list", body: () => ({ dailyNewTarget: 7 }) },
  { route: "/api/stats", method: "GET", kind: "own-list", query: "range=all" },
  { route: "/api/stats/calendar", method: "GET", kind: "own-list" },
  { route: "/api/stats/records", method: "GET", kind: "own-list" },
  { route: "/api/roadmap", method: "GET", kind: "own-list" },
  { route: "/api/roadmap", method: "PATCH", kind: "own-list", body: () => ({ key: ROADMAP_CATEGORIES[0], priority: 2 }) },
  { route: "/api/roadmap/placement", method: "GET", kind: "own-list" },
  {
    route: "/api/roadmap/placement",
    method: "POST",
    kind: "by-id",
    body: (fx) => ({ results: [{ vocabularyId: fx.privateId, known: true, verified: true }] }),
  },
  { route: "/api/roadmap/paths", method: "GET", kind: "own-list" },
  {
    route: "/api/roadmap/paths",
    method: "POST",
    kind: "own-list",
    body: () => ({ name: "b-path", steps: [{ type: "category", value: ROADMAP_CATEGORIES[0] }] }),
  },
  {
    route: "/api/roadmap/paths/[id]",
    method: "PATCH",
    kind: "by-id",
    params: (fx) => ({ id: fx.pathId }),
    body: () => ({ name: "b-rename", active: true }),
  },
  { route: "/api/roadmap/paths/[id]", method: "DELETE", kind: "by-id", params: (fx) => ({ id: fx.pathId }) },

  // ── review ──
  { route: "/api/review", method: "GET", kind: "own-list" },
  { route: "/api/review/forecast", method: "GET", kind: "own-list" },
  { route: "/api/review", method: "POST", kind: "by-id", body: (fx) => ({ cardId: fx.cardId, rating: 1, clientRequestId: rid() }) },
  { route: "/api/review/undo", method: "POST", kind: "by-id", body: (fx) => ({ sessionId: fx.sessionId }) },

  // ── sessions ──
  { route: "/api/sessions", method: "GET", kind: "own-list" },
  { route: "/api/sessions", method: "POST", kind: "own-list", note: "daily", body: () => ({ type: "DAILY" }) },
  {
    route: "/api/sessions",
    method: "POST",
    kind: "own-list",
    note: "practice with A's word",
    body: (fx) => ({ type: "PRACTICE", source: "selected", vocabularyIds: [fx.privateId] }),
  },
  {
    route: "/api/sessions",
    method: "POST",
    kind: "own-list",
    note: "weak with A's word",
    body: (fx) => ({ type: "WEAK", vocabularyIds: [fx.privateId] }),
  },
  { route: "/api/sessions/[id]", method: "GET", kind: "by-id", params: (fx) => ({ id: fx.sessionId }) },
  ...(["pause", "finish", "abandon"] as const).map((action): IsolationCase => ({
    route: "/api/sessions/[id]",
    method: "PATCH",
    kind: "by-id",
    note: action,
    params: (fx) => ({ id: fx.sessionId }),
    body: () => ({ action }),
  })),
  { route: "/api/sessions/[id]/items/[itemId]", method: "GET", kind: "by-id", params: sessionAndItem },
  {
    route: "/api/sessions/[id]/items/[itemId]",
    method: "GET",
    kind: "by-id",
    note: "B's session, A's item",
    params: (fx) => ({ id: fx.intruder.sessionId, itemId: fx.sessionItemId }),
  },
  ...(
    [
      ["complete", () => ({ action: "complete" })],
      ["known", () => ({ action: "known" })],
      ["skip", () => ({ action: "skip" })],
      ["finish-block", () => ({ action: "finish-block" })],
      ["extra", () => ({ action: "extra" })],
      ["review", () => ({ action: "review", rating: 3, clientRequestId: rid() })],
      ["answer", () => ({ action: "answer", answer: "x", clientRequestId: rid() })],
      ["self", () => ({ action: "self", correct: true, clientRequestId: rid() })],
    ] as const
  ).flatMap(([note, body]): IsolationCase[] => [
    { route: "/api/sessions/[id]/items/[itemId]", method: "POST", kind: "by-id", note, params: sessionAndItem, body },
    {
      route: "/api/sessions/[id]/items/[itemId]",
      method: "POST",
      kind: "by-id",
      note: `${note} (B's session, A's item)`,
      params: (fx) => ({ id: fx.intruder.sessionId, itemId: fx.sessionItemId }),
      body,
    },
  ]),
  {
    route: "/api/sessions/[id]/evaluate",
    method: "POST",
    kind: "by-id",
    params: (fx) => ({ id: fx.sessionId }),
    body: (fx) => ({ itemId: fx.sessionItemId, answer: "An answer.", clientRequestId: rid() }),
  },
  {
    route: "/api/sessions/[id]/evaluate",
    method: "POST",
    kind: "by-id",
    note: "B's session, A's item",
    params: (fx) => ({ id: fx.intruder.sessionId }),
    body: (fx) => ({ itemId: fx.sessionItemId, answer: "An answer.", clientRequestId: rid() }),
  },

  // ── tutor ──
  { route: "/api/tutor", method: "GET", kind: "own-list" },
  { route: "/api/tutor/quizzes", method: "GET", kind: "own-list" },
  {
    route: "/api/tutor",
    method: "POST",
    kind: "by-id",
    note: "A's conversation",
    body: (fx) => ({ conversationId: fx.conversationId, message: "hello" }),
  },
  {
    route: "/api/tutor",
    method: "POST",
    kind: "own-list",
    note: "A's word as context",
    body: (fx) => ({ message: "hello", vocabularyIds: [fx.privateId] }),
  },
  { route: "/api/tutor/[id]", method: "GET", kind: "by-id", params: (fx) => ({ id: fx.conversationId }) },
  { route: "/api/tutor/[id]", method: "DELETE", kind: "by-id", params: (fx) => ({ id: fx.conversationId }) },
  { route: "/api/tutor/[id]/quiz", method: "POST", kind: "by-id", params: (fx) => ({ id: fx.conversationId }) },
  {
    route: "/api/tutor/examples",
    method: "POST",
    kind: "by-id",
    body: (fx) => ({ vocabularyId: fx.privateId, en: "Another zz-a-private sentence.", vi: "Một câu khác." }),
  },

  // ── vocabulary ──
  { route: "/api/vocabulary", method: "GET", kind: "own-list", note: "library", query: "facets=1" },
  { route: "/api/vocabulary", method: "GET", kind: "own-list", note: "search", query: "q=zz-a" },
  { route: "/api/vocabulary", method: "POST", kind: "own-list", body: () => ({ doc: draftDocument("b-own-word") }) },
  { route: "/api/vocabulary/quick-add", method: "POST", kind: "own-list", body: () => ({ headword: "b-quick-word" }) },
  { route: "/api/vocabulary/[id]", method: "GET", kind: "by-id", params: id },
  {
    route: "/api/vocabulary/[id]",
    method: "GET",
    kind: "own-list",
    note: "shared word A annotated",
    params: (fx) => ({ id: fx.sharedId }),
  },
  { route: "/api/vocabulary/[id]", method: "PUT", kind: "by-id", params: id, body: () => ({ doc: draftDocument("b-takeover") }) },
  { route: "/api/vocabulary/[id]", method: "DELETE", kind: "by-id", params: id },
  { route: "/api/vocabulary/[id]/enrich", method: "POST", kind: "by-id", params: id, body: () => ({}) },
  { route: "/api/vocabulary/[id]/enrich", method: "POST", kind: "by-id", note: "autoSave", params: id, body: () => ({ autoSave: true }) },
  {
    route: "/api/vocabulary/[id]/enrich",
    method: "PUT",
    kind: "by-id",
    params: id,
    body: () => ({ doc: draftDocument(MARKERS.headword), model: null }),
  },
  ...(
    [
      ["favorite", () => ({ action: "favorite", value: true })],
      ["notes", () => ({ action: "notes", value: "b note" })],
      ["queue", () => ({ action: "queue", value: true })],
      ["hide", () => ({ action: "hide", value: true })],
      ["verify", () => ({ action: "verify", value: "HUMAN_VERIFIED" })],
      ["archive", () => ({ action: "archive" })],
      ["restore", () => ({ action: "restore" })],
      ["known", () => ({ action: "known" })],
      ["introduce", () => ({ action: "introduce" })],
    ] as const
  ).map(([note, body]): IsolationCase => ({
    route: "/api/vocabulary/[id]/actions",
    method: "POST",
    kind: "by-id",
    note,
    params: id,
    body,
  })),
  // A USER may see shared (admin-curated) words but never change their content: 403, shared rows unchanged.
  ...(
    [
      ["edit", "/api/vocabulary/[id]", "PUT", () => ({ doc: draftDocument("mitigate") })],
      ["delete", "/api/vocabulary/[id]", "DELETE", undefined],
      ["enrich preview", "/api/vocabulary/[id]/enrich", "POST", () => ({})],
      ["enrich autoSave", "/api/vocabulary/[id]/enrich", "POST", () => ({ autoSave: true })],
      ["enrich apply", "/api/vocabulary/[id]/enrich", "PUT", () => ({ doc: draftDocument("mitigate"), model: null })],
      ["verify", "/api/vocabulary/[id]/actions", "POST", () => ({ action: "verify", value: "HUMAN_VERIFIED" })],
      ["archive", "/api/vocabulary/[id]/actions", "POST", () => ({ action: "archive" })],
      ["restore", "/api/vocabulary/[id]/actions", "POST", () => ({ action: "restore" })],
    ] as const
  ).map(([name, route, method, body]): IsolationCase => ({
    route,
    method,
    kind: "by-id",
    status: 403,
    note: `shared word: ${name}`,
    params: (fx) => ({ id: fx.sharedId }),
    ...(body ? { body } : {}),
  })),
  {
    route: "/api/tutor/examples",
    method: "POST",
    kind: "by-id",
    status: 403,
    note: "shared word",
    body: (fx) => ({ vocabularyId: fx.sharedId, en: "We mitigate the risk early.", vi: "Chúng tôi giảm thiểu rủi ro sớm." }),
  },
  ...(
    [
      ["archive", () => ({})],
      ["restore", () => ({})],
      ["delete", () => ({})],
      ["update category", () => ({ category: ROADMAP_CATEGORIES[1] })],
      ["update cefr", () => ({ cefr: "A1" })],
      ["update priority", () => ({ priority: 5 })],
      ["update tags", () => ({ addTags: ["b-tag"] })],
    ] as const
  ).map(([note, extra]): IsolationCase => ({
    route: "/api/vocabulary/bulk",
    method: "POST",
    kind: "by-id",
    status: 403,
    note: `shared word: ${note}`,
    body: (fx) => ({ action: note.startsWith("update") ? "update" : note, ids: [fx.sharedId], ...extra() }),
  })),
  {
    route: "/api/vocabulary/[id]/actions",
    method: "POST",
    kind: "by-id",
    note: "suspend A's card",
    params: (fx) => ({ id: fx.sharedId }),
    body: (fx) => ({ action: "suspend-card", cardId: fx.cardId, value: true }),
  },
  ...(["favorite", "notes", "hide"] as const).map((action): IsolationCase => ({
    route: "/api/vocabulary/[id]/actions",
    method: "POST",
    kind: "own-list",
    note: `${action} on the shared word A annotated`,
    params: (fx) => ({ id: fx.sharedId }),
    body: () => ({ action, value: action === "notes" ? "b note" : true }),
  })),
  ...(["archive", "restore", "delete"] as const).map((action): IsolationCase => ({
    route: "/api/vocabulary/bulk",
    method: "POST",
    kind: "by-id",
    note: action,
    body: (fx) => ({ action, ids: [fx.privateId] }),
  })),
  {
    route: "/api/vocabulary/bulk",
    method: "POST",
    kind: "by-id",
    note: "update",
    body: (fx) => ({ action: "update", ids: [fx.privateId], favorite: true, queue: true, addTags: ["b-tag"], addToCollection: "b-coll" }),
  },
  {
    route: "/api/vocabulary/bulk",
    method: "POST",
    kind: "own-list",
    note: "update the shared word A annotated",
    body: (fx) => ({ action: "update", ids: [fx.sharedId], favorite: true, addToCollection: MARKERS.collection }),
  },

  // ── grammar (lessons are shared; the saved score is the caller's own) ──
  {
    route: "/api/grammar/[key]",
    method: "POST",
    kind: "own-list",
    params: () => ({ key: "articles" }),
    body: () => ({ answers: Array(10).fill(0) }),
  },

  // ── start from the beginning (last: it erases B's own learning progress) ──
  { route: "/api/progress/reset", method: "POST", kind: "own-list", body: () => ({ confirm: "RESET" }) },
];
