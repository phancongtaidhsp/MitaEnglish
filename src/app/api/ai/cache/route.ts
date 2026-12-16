import { route } from "@/server/http";
import { clearAiCache } from "@/server/ai/runtime";

export const DELETE = route(async (req) => clearAiCache(req.nextUrl.searchParams.get("task") ?? undefined));
