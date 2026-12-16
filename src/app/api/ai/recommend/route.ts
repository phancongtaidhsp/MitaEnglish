import { route } from "@/server/http";
import { recommendVocabulary } from "@/server/ai/services";

export const POST = route(async () => recommendVocabulary());
