import { z } from "zod";
import { readJson, route } from "@/server/http";
import {
  getResumableSession,
  startDailySession,
  startPracticeSession,
  startTopicSession,
  startWeakSession,
} from "@/server/session/service";
import { EXERCISE_TYPES } from "@/lib/practice/types";
import { ROADMAP_CATEGORIES } from "@/lib/vocabulary/constants";

export const GET = route(async (_req, _params, user) => ({ session: await getResumableSession(user.id) }));

const schema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("DAILY"),
    availableMinutes: z.number().int().min(5).max(240).optional(),
    newTarget: z.number().int().min(0).max(50).optional(),
    extra: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("TOPIC"),
    categoryKey: z.enum(ROADMAP_CATEGORIES).nullable().optional(),
    topic: z.string().max(80).nullable().optional(),
    count: z.number().int().min(1).max(20).optional(),
  }),
  z.object({
    type: z.literal("PRACTICE"),
    types: z.array(z.enum(EXERCISE_TYPES)).max(20).default([]),
    source: z.enum(["recent", "weak", "due-soon", "all", "selected", "favorites"]).default("recent"),
    vocabularyIds: z.array(z.string()).max(200).optional(),
    count: z.number().int().min(1).max(40).optional(),
    categoryKey: z.enum(ROADMAP_CATEGORIES).nullable().optional(),
  }),
  z.object({
    type: z.literal("WEAK"),
    vocabularyIds: z.array(z.string()).max(50).optional(),
    count: z.number().int().min(1).max(20).optional(),
  }),
]);

export const POST = route(async (req, _params, user) => {
  const body = await readJson(req, schema);
  const session =
    body.type === "DAILY"
      ? await startDailySession(user, body)
      : body.type === "TOPIC"
        ? await startTopicSession(user, body)
        : body.type === "WEAK"
          ? await startWeakSession(user, body)
          : await startPracticeSession(user, body);
  return { id: session.id };
});
