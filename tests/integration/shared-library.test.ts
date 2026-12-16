import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import type { Actor } from "@/server/auth/types";
import {
  assertContentEditable,
  assertSharedRemovable,
  canEditContent,
  ownerScopeFor,
  visibleVocabularyWhere,
} from "@/server/vocabulary/access";
import {
  archiveVocabulary,
  deleteVocabulary,
  findVocabularyByHeadword,
  getVocabularyDocument,
  saveVocabulary,
  setFavorite,
  setHidden,
  setPersonalNotes,
  setQueued,
} from "@/server/vocabulary/repository";
import { getVocabularyView, libraryFacets, listVocabulary } from "@/server/vocabulary/queries";
import { createCollection, listCollections, updateCollection } from "@/server/vocabulary/collections";
import { PUT as putVocabularyRoute, DELETE as deleteVocabularyRoute } from "@/app/api/vocabulary/[id]/route";
import { POST as actionsRoute } from "@/app/api/vocabulary/[id]/actions/route";
import { POST as bulkRoute } from "@/app/api/vocabulary/bulk/route";
import { POST as quickAddRoute } from "@/app/api/vocabulary/quick-add/route";
import { POST as enrichRoute } from "@/app/api/vocabulary/[id]/enrich/route";
import { GET as exportRoute } from "@/app/api/export/route";
import { vocabularyFilterSchema } from "@/lib/vocabulary/filters";
import { draftDocument, parseVocabularyDocument, type VocabularyDocument } from "@/lib/vocabulary/schema";
import { authedRequest, createTestUser, requestId, seedTestData, vocabId } from "./helpers";

const ctx = <P extends Record<string, string>>(params: P) => ({ params: Promise.resolve(params) });
const filters = (input: Record<string, unknown> = {}) => vocabularyFilterSchema.parse(input);
const REMOVE_MESSAGE = "People are learning this word; archive it instead.";
const SAVED_MESSAGE = "People have saved data on this word; archive it instead.";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;
let admin: TestUser;
let alice: TestUser;
let bob: TestUser;

beforeEach(async () => {
  await seedTestData(4);
  admin = await createTestUser({ role: "ADMIN" });
  alice = await createTestUser();
  bob = await createTestUser();
});

/** A card (and its review log) for `userId` on the first sense, created directly (review services are converted in Task 7). */
async function giveCard(userId: string, vocabularyId: string, senseOrder = 0) {
  const sense = await prisma.vocabularySense.findFirstOrThrow({ where: { vocabularyId, order: senseOrder } });
  const due = new Date("2030-01-01T00:00:00Z");
  const card = await prisma.flashcard.create({ data: { userId, senseId: sense.id, vocabularyId, kind: "RECOGNITION", due } });
  return card;
}

/** Ids of READY shared entries other than "mitigate". */
async function otherSharedIds(count: number): Promise<string[]> {
  const rows = await prisma.vocabulary.findMany({
    where: { ownerScope: "shared", contentStatus: "READY", headword: { not: "mitigate" } },
    orderBy: { headword: "asc" },
    take: count,
    select: { id: true },
  });
  expect(rows).toHaveLength(count);
  return rows.map((r) => r.id);
}

async function headwords(actor: Actor, input: Record<string, unknown> = {}) {
  const list = await listVocabulary(actor, filters({ pageSize: 100, ...input }));
  return list.items.map((i) => i.headword).sort();
}

describe("access helpers", () => {
  it("builds the visibility filter and scope per role", () => {
    expect(visibleVocabularyWhere(alice)).toEqual({
      OR: [{ ownerScope: "shared", contentStatus: "READY", archivedAt: null }, { ownerId: alice.id }],
    });
    expect(visibleVocabularyWhere(admin)).toEqual({ OR: [{ ownerScope: "shared" }, { ownerId: admin.id }] });
    expect(ownerScopeFor(admin, "shared")).toBe("shared");
    expect(ownerScopeFor(alice, "private")).toBe(alice.id);
    expect(() => ownerScopeFor(alice, "shared")).toThrow(expect.objectContaining({ code: "FORBIDDEN" }));
    expect(canEditContent(alice, { ownerId: null })).toBe(false);
    expect(canEditContent(admin, { ownerId: null })).toBe(true);
    expect(canEditContent(alice, { ownerId: alice.id })).toBe(true);
    expect(canEditContent(admin, { ownerId: alice.id })).toBe(false);
  });

  it("assertContentEditable: 404 when not visible, 403 when visible but not editable", async () => {
    const shared = await vocabId("mitigate");
    const mine = await saveVocabulary(alice, draftDocument("alpha-private"), { source: "MANUAL" });
    await expect(assertContentEditable(alice, shared)).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    await expect(assertContentEditable(bob, mine.id)).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    await expect(assertContentEditable(alice, mine.id)).resolves.toBeUndefined();
    await expect(assertContentEditable(admin, shared)).resolves.toBeUndefined();
    await expect(assertContentEditable(admin, mine.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("shared and private library", () => {
  it("USER sees shared READY + own entries, not shared DRAFT/ARCHIVED, not another user's private", async () => {
    const sharedDraft = await saveVocabulary(admin, draftDocument("shared-draft"), { source: "MANUAL" });
    expect(sharedDraft.status).not.toBe("READY");
    const archivedId = await vocabId("mitigate");
    await archiveVocabulary(admin, archivedId);
    const own = await saveVocabulary(alice, draftDocument("alpha-private"), { source: "MANUAL" });
    const other = await saveVocabulary(bob, draftDocument("beta-private"), { source: "MANUAL" });

    const seen = await headwords(alice, { includeArchived: true });
    expect(seen).toContain("alpha-private");
    expect(seen).not.toContain("shared-draft");
    expect(seen).not.toContain("mitigate");
    expect(seen).not.toContain("beta-private");
    expect(seen).toHaveLength(4); // 3 shared READY + 1 own

    const adminSees = await headwords(admin, { includeArchived: true });
    expect(adminSees).toEqual(expect.arrayContaining(["shared-draft", "mitigate"]));
    expect(adminSees).not.toContain("alpha-private");

    await expect(getVocabularyView(alice, sharedDraft.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(getVocabularyView(alice, other.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(getVocabularyDocument(alice, other.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const view = await getVocabularyView(alice, own.id);
    expect(view).toMatchObject({ ownership: "private", canEdit: true });
    const shared = await getVocabularyView(alice, await vocabId((await headwords(alice)).find((h) => h !== "alpha-private")!));
    expect(shared).toMatchObject({ ownership: "shared", canEdit: false });

    const facets = await libraryFacets(alice);
    expect(Object.values(facets.statusCounts).reduce((a, b) => a + b, 0)).toBe(4);
  });

  it("USER cannot edit/delete/archive/verify a shared entry (403) but can favorite, note, queue and hide it", async () => {
    const id = await vocabId("mitigate");
    const doc = await getVocabularyDocument(alice, id);
    const before = await prisma.vocabulary.findUniqueOrThrow({ where: { id } });

    const put = await putVocabularyRoute(
      authedRequest(alice, "PUT", `/api/vocabulary/${id}`, { doc: { ...doc, mnemonic: "x" } }),
      ctx({ id }),
    );
    expect(put.status).toBe(403);
    expect((await put.json()).error.code).toBe("FORBIDDEN");
    expect((await deleteVocabularyRoute(authedRequest(alice, "DELETE", `/api/vocabulary/${id}`), ctx({ id }))).status).toBe(403);
    for (const body of [{ action: "archive" }, { action: "verify", value: "HUMAN_VERIFIED" }]) {
      const res = await actionsRoute(authedRequest(alice, "POST", `/api/vocabulary/${id}/actions`, body), ctx({ id }));
      expect(res.status).toBe(403);
    }
    for (const body of [
      { action: "delete", ids: [id] },
      { action: "archive", ids: [id] },
      { action: "update", ids: [id], cefr: "C2" },
      { action: "update", ids: [id], addTags: ["mine"] },
    ]) {
      expect((await bulkRoute(authedRequest(alice, "POST", "/api/vocabulary/bulk", body), ctx({}))).status).toBe(403);
    }
    const enrich = await enrichRoute(authedRequest(alice, "POST", `/api/vocabulary/${id}/enrich`, { autoSave: true }), ctx({ id }));
    expect(enrich.status).toBe(403);
    const after = await prisma.vocabulary.findUniqueOrThrow({ where: { id } });
    expect(after.updatedAt).toEqual(before.updatedAt);
    expect(after.contentStatus).toBe("READY");

    const fav = await actionsRoute(
      authedRequest(alice, "POST", `/api/vocabulary/${id}/actions`, { action: "favorite", value: true }),
      ctx({ id }),
    );
    expect(fav.status).toBe(200);
    await setPersonalNotes(alice.id, id, "  my note  ");
    await setQueued(alice.id, id, true);
    const hide = await actionsRoute(
      authedRequest(alice, "POST", `/api/vocabulary/${id}/actions`, { action: "hide", value: true }),
      ctx({ id }),
    );
    expect(hide.status).toBe(200);
    const bulkFav = await bulkRoute(
      authedRequest(alice, "POST", "/api/vocabulary/bulk", { action: "update", ids: [id], favorite: true, queue: true }),
      ctx({}),
    );
    expect(bulkFav.status).toBe(200);
    const progress = await prisma.vocabularyProgress.findUniqueOrThrow({
      where: { userId_vocabularyId: { userId: alice.id, vocabularyId: id } },
    });
    expect(progress).toMatchObject({ isFavorite: true, personalNotes: "my note" });
    expect(progress.queuedAt).not.toBeNull();
    expect(progress.hiddenAt).not.toBeNull();
    const view = await getVocabularyView(alice, id);
    expect(view).toMatchObject({ isFavorite: true, personalNotes: "my note", queued: true, hidden: true });

    await setHidden(alice.id, id, false);
    expect((await getVocabularyView(alice, id)).hidden).toBe(false);
  });

  it("A's favorite and note on a shared word are invisible to B", async () => {
    const id = await vocabId("mitigate");
    await setFavorite(alice.id, id, true);
    await setPersonalNotes(alice.id, id, "zebra mnemonic");
    const forBob = await getVocabularyView(bob, id);
    expect(forBob).toMatchObject({ isFavorite: false, personalNotes: null });
    expect(await headwords(alice, { favorite: "true" })).toEqual(["mitigate"]);
    expect(await headwords(bob, { favorite: "true" })).toEqual([]);
    expect(await headwords(alice, { q: "zebra" })).toEqual(["mitigate"]);
    expect(await headwords(bob, { q: "zebra" })).toEqual([]);
    expect(await headwords(bob, { favorite: "false" })).toContain("mitigate");
    expect(await headwords(alice, { favorite: "false" })).not.toContain("mitigate");
  });

  it("admin cannot delete a shared word or remove a sense once someone has a card; can archive", async () => {
    const id = await vocabId("mitigate");
    const doc = await getVocabularyDocument(admin, id);
    const extra = { ...doc.senses[0]!, id: undefined, meaningVi: "nghĩa thứ hai" };
    const third = { ...doc.senses[0]!, id: undefined, meaningVi: "nghĩa thứ ba" };
    await saveVocabulary(admin, { ...doc, senses: [doc.senses[0]!, extra, third] }, { id, source: "MANUAL" });
    const withSenses = await getVocabularyDocument(admin, id);
    expect(withSenses.senses).toHaveLength(3);

    // A sense nobody learns can still be removed.
    await saveVocabulary(admin, { ...withSenses, senses: withSenses.senses.slice(0, 2) }, { id, source: "MANUAL" });
    const two = await getVocabularyDocument(admin, id);
    expect(two.senses).toHaveLength(2);

    const card = await giveCard(alice.id, id, 1);
    await prisma.reviewLog.create({
      data: {
        userId: alice.id,
        cardId: card.id,
        vocabularyId: id,
        kind: "RECOGNITION",
        rating: 3,
        state: 0,
        due: card.due,
        stability: 0,
        difficulty: 0,
        elapsedDays: 0,
        lastElapsedDays: 0,
        scheduledDays: 0,
        learningSteps: 0,
        reviewedAt: new Date(),
        clientRequestId: requestId(),
        previousCard: {},
        dayKey: "2026-12-16",
      },
    });

    await expect(saveVocabulary(admin, { ...two, senses: [two.senses[0]!] }, { id, source: "MANUAL" })).rejects.toMatchObject({
      code: "CONFLICT",
      status: 409,
      message: REMOVE_MESSAGE,
    });
    await expect(assertSharedRemovable(id, [two.senses[0]!.id!])).resolves.toBeUndefined();
    await expect(assertSharedRemovable(id, [two.senses[1]!.id!])).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(deleteVocabulary(admin, id)).rejects.toMatchObject({ code: "CONFLICT", message: REMOVE_MESSAGE });
    const res = await bulkRoute(authedRequest(admin, "POST", "/api/vocabulary/bulk", { action: "delete", ids: [id] }), ctx({}));
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toBe(REMOVE_MESSAGE);
    expect(await prisma.vocabularySense.count({ where: { vocabularyId: id } })).toBe(2);

    // Editing content and adding senses stays possible.
    const edited = await saveVocabulary(admin, { ...two, mnemonic: "new tip" }, { id, source: "MANUAL" });
    expect(edited.created).toBe(false);
    await archiveVocabulary(admin, id);
    expect((await prisma.vocabulary.findUniqueOrThrow({ where: { id } })).contentStatus).toBe("ARCHIVED");
    expect(await prisma.flashcard.count({ where: { vocabularyId: id } })).toBe(1);

    // A private entry can still be deleted by its owner, cards included.
    const mine = await saveVocabulary(alice, parseVocabularyDocument({ ...doc, headword: "mitigate-mine", senses: [doc.senses[0]!] }), {
      source: "MANUAL",
    });
    await giveCard(alice.id, mine.id);
    await deleteVocabulary(alice, mine.id);
    expect(await prisma.vocabulary.findUnique({ where: { id: mine.id } })).toBeNull();
  });

  it("admin cannot delete a shared word another user favourited or noted (no cards); B's data stays intact", async () => {
    const id = await vocabId("mitigate");
    await setFavorite(bob.id, id, true);
    await setPersonalNotes(bob.id, id, "bob's mnemonic");
    expect(await prisma.flashcard.count({ where: { vocabularyId: id } })).toBe(0);

    await expect(deleteVocabulary(admin, id)).rejects.toMatchObject({ code: "CONFLICT", status: 409, message: SAVED_MESSAGE });
    const single = await deleteVocabularyRoute(authedRequest(admin, "DELETE", `/api/vocabulary/${id}`), ctx({ id }));
    expect(single.status).toBe(409);
    expect((await single.json()).error.message).toBe(SAVED_MESSAGE);
    const bulk = await bulkRoute(authedRequest(admin, "POST", "/api/vocabulary/bulk", { action: "delete", ids: [id] }), ctx({}));
    expect(bulk.status).toBe(409);
    expect((await bulk.json()).error.message).toBe(SAVED_MESSAGE);

    expect(await prisma.vocabulary.findUnique({ where: { id } })).not.toBeNull();
    expect(await getVocabularyView(bob, id)).toMatchObject({ isFavorite: true, personalNotes: "bob's mnemonic" });
  });

  it("another user's collection item, exercise or practice attempt on a shared word also blocks deletion", async () => {
    const inCollection = await vocabId("mitigate");
    const collection = await createCollection(bob.id, { name: "Bob's words" });
    await prisma.collectionItem.create({ data: { collectionId: collection.id, vocabularyId: inCollection } });

    const [withExercise, withAttempt] = await otherSharedIds(2);
    await prisma.exercise.create({ data: { userId: bob.id, type: "CLOZE", vocabularyId: withExercise, payload: {} } });

    await prisma.exerciseAttempt.create({
      data: {
        userId: bob.id,
        exerciseType: "CLOZE",
        vocabularyId: withAttempt,
        skill: "RECOGNITION",
        context: "PRACTICE",
        prompt: {},
        gradingMethod: "EXACT",
        clientRequestId: requestId(),
        dayKey: "2026-12-16",
      },
    });

    for (const id of [inCollection, withExercise, withAttempt]) {
      await expect(deleteVocabulary(admin, id)).rejects.toMatchObject({ code: "CONFLICT", message: SAVED_MESSAGE });
    }
    const bulk = await bulkRoute(
      authedRequest(admin, "POST", "/api/vocabulary/bulk", { action: "delete", ids: [inCollection, withExercise, withAttempt] }),
      ctx({}),
    );
    expect(bulk.status).toBe(409);
    expect(await prisma.vocabulary.count({ where: { id: { in: [inCollection, withExercise, withAttempt] } } })).toBe(3);
    expect(await prisma.collectionItem.count({ where: { collectionId: collection.id } })).toBe(1);
  });

  it("an unused shared word (or one only the deleting admin used) can still be deleted", async () => {
    const unused = await vocabId("mitigate");
    const res = await bulkRoute(authedRequest(admin, "POST", "/api/vocabulary/bulk", { action: "delete", ids: [unused] }), ctx({}));
    expect(res.status).toBe(200);
    expect(await prisma.vocabulary.findUnique({ where: { id: unused } })).toBeNull();

    // The admin's own personal data does not block (it is covered by the admin's own safety backup).
    const [own] = await otherSharedIds(1);
    await setFavorite(admin.id, own, true);
    await setPersonalNotes(admin.id, own, "admin note");
    await prisma.exercise.create({ data: { userId: null, type: "CLOZE", vocabularyId: own, payload: {} } });
    const single = await deleteVocabularyRoute(authedRequest(admin, "DELETE", `/api/vocabulary/${own}`), ctx({ id: own }));
    expect(single.status).toBe(200);
    expect(await prisma.vocabulary.findUnique({ where: { id: own } })).toBeNull();
  });

  it("archived shared word: not introduced to new learners, existing cards still due for reviewers", async () => {
    const id = await vocabId("mitigate");
    const card = await giveCard(alice.id, id);
    await archiveVocabulary(admin, id);

    // A new learner no longer sees it anywhere and cannot queue it for introduction.
    expect(await headwords(bob, { includeArchived: true })).not.toContain("mitigate");
    await expect(getVocabularyView(bob, id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(setQueued(bob.id, id, true)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await findVocabularyByHeadword(bob, "mitigate")).toBeNull();

    // Someone who already learns it keeps the card (same schedule) and can still open the entry to review it.
    const kept = await prisma.flashcard.findUniqueOrThrow({ where: { id: card.id } });
    expect(kept.due).toEqual(card.due);
    expect(kept.suspended).toBe(false);
    const view = await getVocabularyView(alice, id);
    expect(view.contentStatus).toBe("ARCHIVED");
  });

  it("two users may each own a private entry with the same headword", async () => {
    const a = await saveVocabulary(alice, draftDocument("standup"), { source: "MANUAL" });
    const b = await saveVocabulary(bob, draftDocument("standup"), { source: "MANUAL" });
    expect(a.id).not.toBe(b.id);
    const rows = await prisma.vocabulary.findMany({ where: { normalizedKey: "standup" }, orderBy: { createdAt: "asc" } });
    expect(rows.map((r) => [r.ownerId, r.ownerScope])).toEqual([
      [alice.id, alice.id],
      [bob.id, bob.id],
    ]);
    await expect(saveVocabulary(alice, draftDocument(" Standup "), { source: "MANUAL" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await findVocabularyByHeadword(alice, "standup"))?.id).toBe(a.id);

    // A visible shared entry is not duplicated privately; an invisible one (draft) is.
    const shared = await vocabId("mitigate");
    await expect(saveVocabulary(alice, draftDocument("mitigate"), { source: "MANUAL" })).rejects.toMatchObject({
      code: "CONFLICT",
      details: { existingId: shared },
    });
    await saveVocabulary(admin, draftDocument("hidden-draft"), { source: "MANUAL" });
    const priv = await saveVocabulary(alice, draftDocument("hidden-draft"), { source: "MANUAL" });
    expect((await findVocabularyByHeadword(alice, "hidden-draft"))?.id).toBe(priv.id);
    expect(await findVocabularyByHeadword(bob, "hidden-draft")).toBeNull();
  });

  it("a USER-created tag is not listed for another user", async () => {
    const sharedTags = (await libraryFacets(alice)).tags;
    expect(sharedTags.length).toBeGreaterThan(0);
    const sharedTag = sharedTags[0]!;
    const doc: VocabularyDocument = { ...draftDocument("tagged-word"), tags: ["secret-project", sharedTag] };
    const saved = await saveVocabulary(alice, doc, { source: "MANUAL" });
    const tags = await prisma.vocabularyTag.findMany({ where: { vocabularyId: saved.id }, include: { tag: true } });
    expect(Object.fromEntries(tags.map((t) => [t.tag.name, t.tag.ownerScope]))).toEqual({
      "secret-project": alice.id,
      [sharedTag]: "shared",
    });
    expect((await libraryFacets(alice)).tags).toContain("secret-project");
    expect((await libraryFacets(bob)).tags).not.toContain("secret-project");
    expect((await libraryFacets(admin)).tags).not.toContain("secret-project");
    expect(await headwords(alice, { tag: "secret-project" })).toEqual(["tagged-word"]);
  });

  it("USER may only pick existing topics for private entries", async () => {
    const doc = { ...draftDocument("topic-word"), topic: "Brand new topic" };
    await expect(saveVocabulary(alice, doc, { source: "MANUAL" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await prisma.topic.findUnique({ where: { name: "Brand new topic" } })).toBeNull();
    const existing = (await prisma.topic.findFirstOrThrow()).name;
    await expect(saveVocabulary(alice, { ...doc, topic: existing }, { source: "MANUAL" })).resolves.toMatchObject({ created: true });
    await saveVocabulary(admin, { ...draftDocument("admin-topic"), topic: "Admin topic" }, { source: "MANUAL" });
    expect(await prisma.topic.findUnique({ where: { name: "Admin topic" } })).not.toBeNull();
  });
});

describe("saving", () => {
  it("admin writes default to shared and user writes to private; a USER cannot write shared", async () => {
    const a = await saveVocabulary(admin, draftDocument("admin-word"), { source: "MANUAL" });
    const p = await saveVocabulary(admin, draftDocument("admin-private"), { source: "MANUAL", scope: "private" });
    const u = await saveVocabulary(alice, draftDocument("user-word"), { source: "MANUAL" });
    const rows = await prisma.vocabulary.findMany({ where: { id: { in: [a.id, p.id, u.id] } } });
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(a.id)).toMatchObject({ ownerId: null, ownerScope: "shared" });
    expect(byId.get(p.id)).toMatchObject({ ownerId: admin.id, ownerScope: admin.id });
    expect(byId.get(u.id)).toMatchObject({ ownerId: alice.id, ownerScope: alice.id });
    await expect(saveVocabulary(alice, draftDocument("sneaky"), { source: "MANUAL", scope: "shared" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    // Editing keeps the owner.
    await saveVocabulary(alice, { ...draftDocument("user-word"), mnemonic: "tip" }, { id: u.id, source: "MANUAL" });
    expect(await prisma.vocabulary.findUniqueOrThrow({ where: { id: u.id } })).toMatchObject({ ownerId: alice.id });
  });

  it("queue and sourceContext go to the saving user's progress", async () => {
    const doc = { ...draftDocument("contextual"), sourceContext: "Seen in a design review" };
    const saved = await saveVocabulary(alice, doc, { source: "MANUAL", queue: true });
    const progress = await prisma.vocabularyProgress.findUniqueOrThrow({
      where: { userId_vocabularyId: { userId: alice.id, vocabularyId: saved.id } },
    });
    expect(progress.queuedAt).not.toBeNull();
    expect(progress.sourceContext).toBe("Seen in a design review");
    expect((await getVocabularyDocument(alice, saved.id)).sourceContext).toBe("Seen in a design review");
    expect((await getVocabularyView(alice, saved.id)).doc.sourceContext).toBe("Seen in a design review");

    // Admin's context on a shared entry is the admin's own.
    const shared = await vocabId("mitigate");
    const sharedDoc = await getVocabularyDocument(admin, shared);
    await saveVocabulary(admin, { ...sharedDoc, sourceContext: "admin context" }, { id: shared, source: "MANUAL" });
    expect((await getVocabularyDocument(alice, shared)).sourceContext).toBeNull();
    expect((await getVocabularyDocument(admin, shared)).sourceContext).toBe("admin context");
  });

  it("quick-add of a visible shared word queues it for the user without a private copy", async () => {
    const res = await quickAddRoute(
      authedRequest(alice, "POST", "/api/vocabulary/quick-add", { headword: "Mitigate", queue: true }),
      ctx({}),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    const shared = await vocabId("mitigate");
    expect(body).toMatchObject({ id: shared, existed: true });
    expect(await prisma.vocabulary.count({ where: { normalizedKey: "mitigate" } })).toBe(1);
    const progress = await prisma.vocabularyProgress.findUniqueOrThrow({
      where: { userId_vocabularyId: { userId: alice.id, vocabularyId: shared } },
    });
    expect(progress.queuedAt).not.toBeNull();

    const created = await quickAddRoute(authedRequest(bob, "POST", "/api/vocabulary/quick-add", { headword: "brand-new" }), ctx({}));
    const createdBody = await created.json();
    expect(createdBody.existed).toBe(false);
    expect(await prisma.vocabulary.findUniqueOrThrow({ where: { id: createdBody.id } })).toMatchObject({ ownerId: bob.id });
  });
});

describe("collections are per user", () => {
  it("keeps names, listings and lookups separate", async () => {
    const a = await createCollection(alice.id, { name: "Sprint" });
    await createCollection(bob.id, { name: "Sprint" });
    expect((await listCollections(alice.id)).map((c) => c.id)).toEqual([a.id]);
    await expect(updateCollection(bob.id, a.id, { name: "Hijacked" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(createCollection(alice.id, { name: "Sprint" })).rejects.toMatchObject({ code: "CONFLICT" });

    const id = await vocabId("mitigate");
    await bulkRoute(
      authedRequest(alice, "POST", "/api/vocabulary/bulk", { action: "update", ids: [id], addToCollection: "Sprint" }),
      ctx({}),
    );
    expect(await headwords(alice, { collection: "Sprint" })).toEqual(["mitigate"]);
    expect(await headwords(bob, { collection: "Sprint" })).toEqual([]);
    expect((await libraryFacets(bob)).collections.map((c) => c.count)).toEqual([0]);
  });
});

describe("export", () => {
  it("exports only visible entries plus the caller's personal fields", async () => {
    const own = await saveVocabulary(alice, draftDocument("alice-only"), { source: "MANUAL" });
    const id = await vocabId("mitigate");
    await setFavorite(alice.id, id, true);
    await setPersonalNotes(alice.id, id, "note for export");

    const aliceJson = await (await exportRoute(authedRequest(alice, "GET", "/api/export?format=json"), ctx({}))).json();
    const aliceEntries = aliceJson.entries as { headword: string; personal?: { favorite: boolean; notes: string | null } }[];
    expect(aliceEntries.map((e) => e.headword)).toContain("alice-only");
    expect(aliceEntries.find((e) => e.headword === "mitigate")?.personal).toMatchObject({ favorite: true, notes: "note for export" });

    const bobJson = await (await exportRoute(authedRequest(bob, "GET", "/api/export?format=json"), ctx({}))).json();
    const bobEntries = bobJson.entries as { headword: string; personal?: { favorite: boolean; notes: string | null } }[];
    expect(bobEntries.map((e) => e.headword)).not.toContain("alice-only");
    expect(bobEntries.find((e) => e.headword === "mitigate")?.personal).toMatchObject({ favorite: false, notes: null });

    // Explicit ids of another user's entry are ignored, not leaked.
    const csv = await (await exportRoute(authedRequest(bob, "GET", `/api/export?format=csv&ids=${own.id}`), ctx({}))).text();
    expect(csv.trim().split("\n")).toHaveLength(1);
  });
});
