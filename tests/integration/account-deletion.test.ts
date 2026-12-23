import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { DELETE as accountDELETE } from "@/app/api/account/route";
import { DELETE as adminUserDELETE } from "@/app/api/admin/users/[id]/route";
import { GET as meGET } from "@/app/api/auth/me/route";
import { THROTTLE_LIMITS } from "@/server/auth/throttle";
import { prisma } from "@/server/db";
import { listSafetyBackups, writeSafetyBackup } from "@/server/backup/service";
import { LEGACY_OWNER_ID } from "@/server/auth/constants";
import { introduceVocabulary } from "@/server/srs/review-service";
import { deleteVocabulary } from "@/server/vocabulary/repository";
import { authedRequest, createTestUser, resetDatabase, seedTestData, TEST_USER_PASSWORD, vocabId } from "./helpers";

type Handler = (req: NextRequest, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
type TestUser = Awaited<ReturnType<typeof createTestUser>>;

async function call(handler: Handler, req: NextRequest, params: Record<string, string> = {}) {
  const res = await handler(req, { params: Promise.resolve(params) });
  const body = (await res.json().catch(() => null)) as { error?: { code: string; message: string } } | null;
  return { status: res.status, body, res };
}

const deleteOwn = (user: TestUser, body: Record<string, unknown>) =>
  call(accountDELETE as Handler, authedRequest(user, "DELETE", "/api/account", body));
const adminDelete = (admin: TestUser, id: string) =>
  call(adminUserDELETE as Handler, authedRequest(admin, "DELETE", `/api/admin/users/${id}`), { id });

/** A private entry, a private tag on it, a favourite on a shared word, an AI usage row and a safety backup. */
async function giveData(user: TestUser, sharedId: string) {
  const entry = await prisma.vocabulary.create({
    data: {
      ownerId: user.id,
      ownerScope: user.id,
      headword: `zz-private-${user.id}`,
      normalizedKey: `zz-private-${user.id}`,
      lemma: "zz",
      missingFields: [],
      fieldProvenance: {},
    },
  });
  const tag = await prisma.tag.create({ data: { ownerScope: user.id, name: "mine" } });
  await prisma.vocabularyTag.create({ data: { vocabularyId: entry.id, tagId: tag.id } });
  await prisma.vocabularyProgress.create({
    data: { userId: user.id, vocabularyId: sharedId, isFavorite: true, personalNotes: "my note", weakReasons: [] },
  });
  await prisma.aIUsageLog.create({
    data: { userId: user.id, task: "test", provider: "mock", model: "mock", costUsd: 0.25, success: true },
  });
  await writeSafetyBackup(user.id, "test");
  return { entryId: entry.id, tagId: tag.id };
}

let sharedId: string;

beforeEach(async () => {
  await seedTestData(4);
  sharedId = await vocabId("mitigate");
});

describe("deleting your own account", () => {
  it("removes the user and all their data immediately, keeps the AI cost and everyone else's data", async () => {
    const alice = await createTestUser({ email: "alice@example.com" });
    const bob = await createTestUser({ email: "bob@example.com" });
    const a = await giveData(alice, sharedId);
    const b = await giveData(bob, sharedId);

    const res = await deleteOwn(alice, { password: TEST_USER_PASSWORD });
    expect(res.status).toBe(200);
    expect(
      res.res.headers
        .getSetCookie()
        .some((c) => c.startsWith("vf_session=;") || /vf_session=; /.test(c) || /vf_session=;?\s*Max-Age=0/i.test(c)),
    ).toBe(true);

    expect(await prisma.user.findUnique({ where: { id: alice.id } })).toBeNull();
    expect(await prisma.authSession.count({ where: { userId: alice.id } })).toBe(0);
    expect(await prisma.vocabulary.findUnique({ where: { id: a.entryId } })).toBeNull();
    expect(await prisma.tag.findUnique({ where: { id: a.tagId } })).toBeNull();
    expect(await prisma.vocabularyProgress.count({ where: { userId: alice.id } })).toBe(0);
    expect(await listSafetyBackups(alice.id)).toEqual([]);

    // The cost stays in the system-wide totals, without a user.
    const usage = await prisma.aIUsageLog.findMany({ where: { costUsd: 0.25 } });
    expect(usage).toHaveLength(2);
    expect(usage.filter((u) => u.userId === null)).toHaveLength(1);

    // Bob and the shared library are untouched.
    expect(await prisma.vocabulary.findUnique({ where: { id: b.entryId } })).not.toBeNull();
    expect(await prisma.tag.findUnique({ where: { id: b.tagId } })).not.toBeNull();
    expect(await prisma.vocabularyProgress.count({ where: { userId: bob.id } })).toBe(1);
    expect(await prisma.vocabulary.findUnique({ where: { id: sharedId } })).not.toBeNull();
    expect((await listSafetyBackups(bob.id)).length).toBe(1);

    // The old session no longer works.
    const me = await call(meGET as Handler, authedRequest(alice, "GET", "/api/auth/me"));
    expect((me.body as { user: unknown } | null)?.user ?? null).toBeNull();
  });

  it("removes cards, Google links and conversations, keeps other users' collections, and frees a shared word", async () => {
    const alice = await createTestUser({ email: "alice@example.com" });
    const bob = await createTestUser({ email: "bob@example.com" });
    const admin = await createTestUser({ email: "boss@example.com", role: "ADMIN" });
    await introduceVocabulary(alice.id, sharedId);
    await prisma.oAuthAccount.create({ data: { userId: alice.id, provider: "google", providerAccountId: "alice-sub" } });
    await prisma.aIConversation.create({ data: { userId: alice.id, title: "alice chat", contextVocabularyIds: [] } });
    const bobCollection = await prisma.collection.create({ data: { userId: bob.id, name: "bob list" } });
    await prisma.collectionItem.create({ data: { collectionId: bobCollection.id, vocabularyId: sharedId } });

    // While Alice learns the shared word, nobody else can delete it.
    await expect(deleteVocabulary(admin, sharedId)).rejects.toMatchObject({ status: 409 });

    expect((await deleteOwn(alice, { password: TEST_USER_PASSWORD })).status).toBe(200);
    expect(await prisma.flashcard.count({ where: { userId: alice.id } })).toBe(0);
    expect(await prisma.oAuthAccount.count({ where: { userId: alice.id } })).toBe(0);
    expect(await prisma.aIConversation.count({ where: { userId: alice.id } })).toBe(0);
    expect(await prisma.collectionItem.count({ where: { collectionId: bobCollection.id } })).toBe(1);

    // Bob's collection still holds it, so the shared word stays protected; once Bob's item goes, the
    // admin can delete it.
    await expect(deleteVocabulary(admin, sharedId)).rejects.toMatchObject({ status: 409 });
    await prisma.collectionItem.deleteMany({ where: { collectionId: bobCollection.id } });
    await deleteVocabulary(admin, sharedId);
    expect(await prisma.vocabulary.count({ where: { id: sharedId } })).toBe(0);
  });

  it("refuses a wrong password, deletes nothing, and throttles repeated guesses", async () => {
    const alice = await createTestUser({ email: "alice@example.com" });
    for (let i = 0; i < THROTTLE_LIMITS.LOGIN_PAIR.max; i++) {
      const res = await deleteOwn(alice, { password: "not-the-password" });
      expect(res.status).toBe(400);
      expect(res.body?.error?.code).toBe("INVALID_PASSWORD");
    }
    expect((await deleteOwn(alice, { password: TEST_USER_PASSWORD })).status).toBe(429);
    expect(await prisma.user.count({ where: { id: alice.id } })).toBe(1);
  });

  it("asks a Google-only user to type their email instead of a password", async () => {
    const gina = await createTestUser({ email: "gina@example.com", password: null });
    const wrong = await deleteOwn(gina, { email: "someone-else@example.com" });
    expect(wrong.status).toBe(400);
    expect(wrong.body?.error?.code).toBe("CONFIRMATION_MISMATCH");
    expect(await prisma.user.count({ where: { id: gina.id } })).toBe(1);

    expect((await deleteOwn(gina, { email: "  Gina@Example.com " })).status).toBe(200);
    expect(await prisma.user.count({ where: { id: gina.id } })).toBe(0);
  });

  it("does not let the last active administrator delete themselves", async () => {
    // seedTestData leaves legacy-owner as a claimed admin; disable it so the new admin is the last one.
    await prisma.user.update({ where: { id: LEGACY_OWNER_ID }, data: { disabledAt: new Date() } });
    const admin = await createTestUser({ email: "boss@example.com", role: "ADMIN" });
    const res = await deleteOwn(admin, { password: TEST_USER_PASSWORD });
    expect(res.status).toBe(409);
    expect(res.body?.error?.code).toBe("LAST_ADMIN");
    expect(await prisma.user.count({ where: { id: admin.id } })).toBe(1);

    await prisma.user.update({ where: { id: LEGACY_OWNER_ID }, data: { disabledAt: null } });
    expect((await deleteOwn(admin, { password: TEST_USER_PASSWORD })).status).toBe(200);
  });
});

describe("an administrator deleting a user", () => {
  it("deletes another user and their data", async () => {
    const admin = await createTestUser({ email: "boss@example.com", role: "ADMIN" });
    const carol = await createTestUser({ email: "carol@example.com" });
    const c = await giveData(carol, sharedId);
    const res = await adminDelete(admin, carol.id);
    expect(res.status).toBe(200);
    expect(await prisma.user.count({ where: { id: carol.id } })).toBe(0);
    expect(await prisma.vocabulary.findUnique({ where: { id: c.entryId } })).toBeNull();
    expect(await listSafetyBackups(carol.id)).toEqual([]);
  });

  it("is refused to normal users, for yourself, for unknown ids and for the unclaimed owner", async () => {
    const admin = await createTestUser({ email: "boss@example.com", role: "ADMIN" });
    const user = await createTestUser({ email: "user@example.com" });
    expect((await adminDelete(user, admin.id)).status).toBe(403);

    const self = await adminDelete(admin, admin.id);
    expect(self.status).toBe(409);
    expect(self.body?.error?.code).toBe("DELETE_SELF");

    expect((await adminDelete(admin, "does-not-exist")).status).toBe(404);

    await resetDatabase({ claimLegacy: false });
    const admin2 = await createTestUser({ email: "boss2@example.com", role: "ADMIN" });
    expect((await adminDelete(admin2, LEGACY_OWNER_ID)).status).toBe(404);
    expect(await prisma.user.count({ where: { id: LEGACY_OWNER_ID } })).toBe(1);
  });

  it("can delete another administrator (the acting admin always remains)", async () => {
    const boss = await createTestUser({ email: "boss@example.com", role: "ADMIN" });
    const other = await createTestUser({ email: "other-admin@example.com", role: "ADMIN" });
    expect((await adminDelete(boss, other.id)).status).toBe(200);
    expect(await prisma.user.count({ where: { id: other.id } })).toBe(0);
  });
});
