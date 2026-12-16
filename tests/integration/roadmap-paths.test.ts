import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { createLearningPath, deleteLearningPath, getLearningPaths, updateLearningPath } from "@/server/roadmap/paths";
import { applyPlacementResults, getPlacementSample, getRoadmap, updateRoadmapCategory } from "@/server/roadmap/service";
import { startTopicSession } from "@/server/session/service";
import { getSettings } from "@/server/settings/service";
import { createTestUser, seedTestData } from "./helpers";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;

describe("roadmap: subtopics and custom learning paths", () => {
  let topicA: string;
  let topicB: string;
  let alice: TestUser;
  let bob: TestUser;

  beforeAll(async () => {
    await seedTestData(30);
    alice = await createTestUser({ email: "alice@example.com" });
    bob = await createTestUser({ email: "bob@example.com" });
    const topics = await prisma.topic.findMany({
      where: { vocabularies: { some: { contentStatus: "READY" } } },
      orderBy: { name: "asc" },
      select: { name: true },
    });
    expect(topics.length).toBeGreaterThanOrEqual(2);
    topicA = topics[0]!.name;
    topicB = topics[1]!.name;
  });

  it("groups every topic with its subtopics (no truncation)", async () => {
    const r = await getRoadmap(alice.id);
    const topicCount = r.categories.reduce((n, c) => n + c.topics.length, 0);
    const distinct = await prisma.vocabulary.findMany({ distinct: ["topicId", "categoryKey"], select: { topicId: true } });
    expect(topicCount).toBe(distinct.length);
    for (const c of r.categories) {
      for (const t of c.topics) {
        expect(t.subtopics.reduce((n, s) => n + s.total, 0)).toBe(t.total);
        expect(t.subtopics.reduce((n, s) => n + s.learned, 0)).toBe(t.learned);
      }
    }
    expect(r.paths).toEqual([]);
    expect(r.recommended?.source).toBe("roadmap");
  });

  it("creates a path, makes it active and recommends its first step", async () => {
    const path = await createLearningPath(alice.id, {
      name: "  Incidents first ",
      steps: [
        { type: "topic", value: topicB },
        { type: "topic", value: topicA },
        { type: "topic", value: topicB },
      ],
    });
    expect(path.name).toBe("Incidents first");
    expect(path.steps).toEqual([
      { type: "topic", value: topicB },
      { type: "topic", value: topicA },
    ]);
    const settings = await getSettings(alice.id);
    expect(settings.activePathId).toBe(path.id);

    const r = await getRoadmap(alice.id);
    expect(r.recommended).toMatchObject({ source: "path", pathId: path.id, topic: topicB });
    expect(r.paths[0]).toMatchObject({ id: path.id, active: true, nextStepIndex: 0 });
  });

  it("rejects unknown topics and categories", async () => {
    await expect(createLearningPath(alice.id, { name: "Bad", steps: [{ type: "topic", value: "No such topic" }] })).rejects.toThrow(
      /Unknown topic/,
    );
    await expect(createLearningPath(alice.id, { name: "Bad", steps: [{ type: "category", value: "NOPE" }] })).rejects.toThrow(
      /Unknown category/,
    );
    await expect(createLearningPath(alice.id, { name: "Empty", steps: [] })).rejects.toThrow(/at least one/);
  });

  it("advances to the next step once a topic has no unlearned READY words", async () => {
    const { paths } = await getLearningPaths(alice.id);
    const path = paths[0]!;
    // Learn every READY word in the first topic through the existing TOPIC session.
    const session = await startTopicSession(alice, { topic: topicB, count: 20 });
    expect(session.id).toBeTruthy();
    const ready = await prisma.vocabulary.findMany({ where: { topic: { name: topicB }, contentStatus: "READY" }, select: { id: true } });
    for (const v of ready) {
      await prisma.vocabularyProgress.upsert({
        where: { userId_vocabularyId: { userId: alice.id, vocabularyId: v.id } },
        create: { userId: alice.id, vocabularyId: v.id, weakReasons: [], introducedAt: new Date() },
        update: { introducedAt: new Date() },
      });
    }
    const after = (await getLearningPaths(alice.id)).paths.find((p) => p.id === path.id)!;
    expect(after.steps[0]!.available).toBe(0);
    expect(after.nextStepIndex).toBe(1);
    expect((await getRoadmap(alice.id)).recommended).toMatchObject({ source: "path", topic: topicA });
  });

  it("skips steps whose category is disabled", async () => {
    const cat = await prisma.vocabulary.findFirstOrThrow({ where: { topic: { name: topicA } }, select: { categoryKey: true } });
    await updateRoadmapCategory(alice.id, cat.categoryKey!, { enabled: false });
    const p = (await getLearningPaths(alice.id)).paths[0]!;
    expect(p.steps[1]!.available).toBe(0);
    await updateRoadmapCategory(alice.id, cat.categoryKey!, { enabled: true });
  });

  it("renames, reorders, deactivates and deletes", async () => {
    const id = (await getLearningPaths(alice.id)).paths[0]!.id;
    const renamed = await updateLearningPath(alice.id, id, {
      name: "Renamed",
      steps: [
        { type: "topic", value: topicA },
        { type: "topic", value: topicB },
      ],
    });
    expect(renamed.name).toBe("Renamed");
    expect(renamed.steps[0]!.value).toBe(topicA);

    await updateLearningPath(alice.id, id, { active: false });
    expect((await getSettings(alice.id)).activePathId).toBeNull();
    expect((await getRoadmap(alice.id)).recommended?.source).toBe("roadmap");

    await updateLearningPath(alice.id, id, { active: true });
    await deleteLearningPath(alice.id, id);
    const settings = await getSettings(alice.id);
    expect(settings.learningPaths).toEqual([]);
    expect(settings.activePathId).toBeNull();
    await expect(deleteLearningPath(alice.id, id)).rejects.toThrow(/not found/);
  });

  describe("isolation between users", () => {
    it("path progress, paths and active path belong to one user", async () => {
      const bobBefore = await getRoadmap(bob.id);
      expect(bobBefore.paths).toEqual([]);
      expect(bobBefore.activePathId).toBeNull();
      const path = await createLearningPath(alice.id, { name: "Mine", steps: [{ type: "topic", value: topicA }] });
      expect((await getLearningPaths(bob.id)).paths).toEqual([]);
      expect((await getRoadmap(bob.id)).recommended?.source).toBe("roadmap");
      await expect(updateLearningPath(bob.id, path.id, { name: "Hijack" })).rejects.toThrow(/not found/);
      await expect(deleteLearningPath(bob.id, path.id)).rejects.toThrow(/not found/);
      expect((await getLearningPaths(alice.id)).paths.map((p) => p.name)).toEqual(["Mine"]);

      // Alice learning every word of the topic does not move Bob's path progress.
      const bobPath = await createLearningPath(bob.id, { name: "Bob", steps: [{ type: "topic", value: topicA }] });
      const ready = await prisma.vocabulary.findMany({ where: { topic: { name: topicA }, contentStatus: "READY" }, select: { id: true } });
      for (const v of ready)
        await prisma.vocabularyProgress.upsert({
          where: { userId_vocabularyId: { userId: alice.id, vocabularyId: v.id } },
          create: { userId: alice.id, vocabularyId: v.id, weakReasons: [], introducedAt: new Date() },
          update: { introducedAt: new Date() },
        });
      const bobProgress = (await getLearningPaths(bob.id)).paths.find((p) => p.id === bobPath.id)!;
      expect(bobProgress.learned).toBe(0);
      expect(bobProgress.steps[0]!.available).toBe(ready.length);
      expect((await getLearningPaths(alice.id)).paths[0]!.learned).toBe(ready.length);
    });

    it("roadmap counts come from the user's own progress", async () => {
      const aliceLearned = (await getRoadmap(alice.id)).totalLearned;
      expect(aliceLearned).toBeGreaterThan(0);
      expect((await getRoadmap(bob.id)).totalLearned).toBe(0);
    });

    it("a category toggle changes only that user's roadmap and falls back to the catalog", async () => {
      const before = (await getRoadmap(bob.id)).categories;
      const key = before.find((c) => c.total > 0)!.key;
      const catalog = await prisma.roadmapCategory.findUniqueOrThrow({ where: { key } });
      await updateRoadmapCategory(alice.id, key, { enabled: !catalog.enabled, priority: 5, target: 77 });
      const a = (await getRoadmap(alice.id)).categories.find((c) => c.key === key)!;
      const b = (await getRoadmap(bob.id)).categories.find((c) => c.key === key)!;
      expect(a).toMatchObject({ enabled: !catalog.enabled, priority: 5, target: 77 });
      expect(b).toMatchObject({ enabled: catalog.enabled, priority: catalog.priority, target: catalog.target });
      // A partial update keeps earlier overrides and the catalog row is untouched.
      await updateRoadmapCategory(alice.id, key, { priority: 2 });
      expect((await getRoadmap(alice.id)).categories.find((c) => c.key === key)).toMatchObject({
        enabled: !catalog.enabled,
        priority: 2,
        target: 77,
      });
      expect(await prisma.roadmapCategory.findUniqueOrThrow({ where: { key } })).toMatchObject({
        enabled: catalog.enabled,
        priority: catalog.priority,
      });
      expect(await prisma.userCategoryPref.count({ where: { userId: bob.id } })).toBe(0);
    });

    it("hides other users' private words from roadmap totals", async () => {
      const total = (await getRoadmap(bob.id)).categories.reduce((n, c) => n + c.total, 0);
      const one = await prisma.vocabulary.findFirstOrThrow({ where: { contentStatus: "READY", ownerScope: "shared" } });
      await prisma.vocabulary.update({ where: { id: one.id }, data: { ownerId: alice.id, ownerScope: alice.id } });
      expect((await getRoadmap(bob.id)).categories.reduce((n, c) => n + c.total, 0)).toBe(total - 1);
      await prisma.vocabulary.update({ where: { id: one.id }, data: { ownerId: null, ownerScope: "shared" } });
    });

    it("placement samples visible unlearned words and marks only the actor's words as known", async () => {
      const carol = await createTestUser({ email: "carol@example.com" });
      const sample = await getPlacementSample(carol, 6);
      expect(sample.length).toBeGreaterThan(0);
      const priv = await prisma.vocabulary.findFirstOrThrow({ where: { contentStatus: "READY", ownerScope: "shared" } });
      await prisma.vocabulary.update({ where: { id: priv.id }, data: { ownerId: bob.id, ownerScope: bob.id } });
      expect((await getPlacementSample(carol, 50)).map((i) => i.vocabularyId)).not.toContain(priv.id);
      await expect(applyPlacementResults(carol, [{ vocabularyId: priv.id, known: true, verified: true }])).rejects.toThrow(/not found/);
      expect(await prisma.vocabularyProgress.count({ where: { vocabularyId: priv.id, knownAt: { not: null } } })).toBe(0);
      await prisma.vocabulary.update({ where: { id: priv.id }, data: { ownerId: null, ownerScope: "shared" } });

      const picks = sample.slice(0, 3).map((i) => ({ vocabularyId: i.vocabularyId, known: true, verified: true }));
      const res = await applyPlacementResults(carol, picks);
      expect(res.markedKnown).toBe(3);
      const ids = picks.map((p) => p.vocabularyId);
      expect(
        await prisma.vocabularyProgress.count({ where: { userId: carol.id, vocabularyId: { in: ids }, knownAt: { not: null } } }),
      ).toBe(3);
      expect(await prisma.vocabularyProgress.count({ where: { userId: bob.id, vocabularyId: { in: ids }, knownAt: { not: null } } })).toBe(
        0,
      );
      expect((await getPlacementSample(carol, 50)).map((i) => i.vocabularyId)).not.toContain(ids[0]);
    });
  });
});
