import { z } from "zod";
import { readJson, route } from "@/server/http";
import { undoLastReview } from "@/server/srs/review-service";

const schema = z.object({ sessionId: z.string().optional() });

export const POST = route(async (req) => undoLastReview(await readJson(req, schema)));
