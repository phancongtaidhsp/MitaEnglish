import { z } from "zod";
import { readJson, route } from "@/server/http";
import { getReviewCard } from "@/server/srs/review-view";
import { submitReview } from "@/server/srs/review-service";

/** Next due card (with prompt, answer, interval previews and full vocabulary details). */
export const GET = route(async (req, _params, user) => {
  const kind = req.nextUrl.searchParams.get("kind");
  return getReviewCard(user.id, { kinds: kind === "RECOGNITION" || kind === "PRODUCTION" ? [kind] : undefined });
});

const submitSchema = z.object({
  cardId: z.string(),
  rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  clientRequestId: z.string().min(8).max(100),
  durationMs: z.number().int().min(0).max(3_600_000).optional(),
  expectedVersion: z.number().int().optional(),
  variant: z.string().max(30).optional(),
});

export const POST = route(async (req, _params, user) => submitReview(user.id, await readJson(req, submitSchema)));
