import { route } from "@/server/http";
import { recommendVocabulary } from "@/server/ai/services";

export const POST = route(async (_req, _params, user) => recommendVocabulary(user));
