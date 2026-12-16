import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { createLearningPath, deleteLearningPath, getLearningPaths, updateLearningPath } from "@/server/roadmap/paths";
import { getRoadmap, updateRoadmapCategory } from "@/server/roadmap/service";
import { startTopicSession } from "@/server/session/service";
import { getSettings } from "@/server/settings/service";
import { seedTestData } from "./helpers";

describe("roadmap: subtopics and custom learning paths", () => {
  let topicA: string;
  let topicB: string;

  beforeAll(async () => {
    await seedTestData(30);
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
    const r = await getRoadmap();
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
    const path = await createLearningPath({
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
    const settings = await getSettings();
    expect(settings.activePathId).toBe(path.id);

    const r = await getRoadmap();
    expect(r.recommended).toMatchObject({ source: "path", pathId: path.id, topic: topicB });
    expect(r.paths[0]).toMatchObject({ id: path.id, active: true, nextStepIndex: 0 });
  });

  it("rejects unknown topics and categories", async () => {
    await expect(createLearningPath({ name: "Bad", steps: [{ type: "topic", value: "No such topic" }] })).rejects.toThrow(/Unknown topic/);
    await expect(createLearningPath({ name: "Bad", steps: [{ type: "category", value: "NOPE" }] })).rejects.toThrow(/Unknown category/);
    await expect(createLearningPath({ name: "Empty", steps: [] })).rejects.toThrow(/at least one/);
  });

  it("advances to the next step once a topic has no unlearned READY words", async () => {
    const { paths } = await getLearningPaths();
    const path = paths[0]!;
    // Learn every READY word in the first topic through the existing TOPIC session.
    const session = await startTopicSession({ topic: topicB, count: 20 });
    expect(session.id).toBeTruthy();
    await prisma.vocabulary.updateMany({
      where: { topic: { name: topicB }, contentStatus: "READY" },
      data: { introducedAt: new Date() },
    });
    const after = (await getLearningPaths()).paths.find((p) => p.id === path.id)!;
    expect(after.steps[0]!.available).toBe(0);
    expect(after.nextStepIndex).toBe(1);
    expect((await getRoadmap()).recommended).toMatchObject({ source: "path", topic: topicA });
  });

  it("skips steps whose category is disabled", async () => {
    const cat = await prisma.vocabulary.findFirstOrThrow({ where: { topic: { name: topicA } }, select: { categoryKey: true } });
    await updateRoadmapCategory(cat.categoryKey!, { enabled: false });
    const p = (await getLearningPaths()).paths[0]!;
    expect(p.steps[1]!.available).toBe(0);
    await updateRoadmapCategory(cat.categoryKey!, { enabled: true });
  });

  it("renames, reorders, deactivates and deletes", async () => {
    const id = (await getLearningPaths()).paths[0]!.id;
    const renamed = await updateLearningPath(id, {
      name: "Renamed",
      steps: [
        { type: "topic", value: topicA },
        { type: "topic", value: topicB },
      ],
    });
    expect(renamed.name).toBe("Renamed");
    expect(renamed.steps[0]!.value).toBe(topicA);

    await updateLearningPath(id, { active: false });
    expect((await getSettings()).activePathId).toBeNull();
    expect((await getRoadmap()).recommended?.source).toBe("roadmap");

    await updateLearningPath(id, { active: true });
    await deleteLearningPath(id);
    const settings = await getSettings();
    expect(settings.learningPaths).toEqual([]);
    expect(settings.activePathId).toBeNull();
    await expect(deleteLearningPath(id)).rejects.toThrow(/not found/);
  });
});
