import { z } from "zod";
import { readJson, route } from "@/server/http";
import { getPassedScreen, performItemAction } from "@/server/session/service";

const rid = z.string().min(8).max(100);
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("complete") }),
  z.object({ action: z.literal("known") }),
  z.object({ action: z.literal("skip") }),
  z.object({ action: z.literal("finish-block") }),
  z.object({ action: z.literal("extra") }),
  z.object({
    action: z.literal("review"),
    rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
    clientRequestId: rid,
    durationMs: z.number().int().min(0).max(3_600_000).optional(),
    cardId: z.string().optional(),
    expectedVersion: z.number().int().optional(),
    variant: z.string().max(30).optional(),
  }),
  z.object({
    action: z.literal("answer"),
    answer: z.unknown(),
    clientRequestId: rid,
    hintUsed: z.boolean().optional(),
    responseMs: z.number().int().min(0).max(3_600_000).optional(),
  }),
  z.object({
    action: z.literal("self"),
    correct: z.boolean(),
    answer: z.string().max(5000).optional(),
    clientRequestId: rid,
    hintUsed: z.boolean().optional(),
    responseMs: z.number().int().min(0).max(3_600_000).optional(),
  }),
]);

/** A screen already passed, read-only ("Back"). `review` picks one rated card of a review block. */
export const GET = route<{ id: string; itemId: string }>(async (req, { id, itemId }, user) =>
  getPassedScreen(user.id, id, itemId, new URL(req.url).searchParams.get("review") ?? undefined),
);

export const POST = route<{ id: string; itemId: string }>(async (req, { id, itemId }, user) =>
  performItemAction(user.id, id, itemId, await readJson(req, schema)),
);
