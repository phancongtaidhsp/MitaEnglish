import { adminRoute } from "@/server/http";
import { clearAiCache } from "@/server/ai/runtime";

/** The AI cache is shared infrastructure (every user's entries): only administrators may clear it. */
export const DELETE = adminRoute(async (req) => clearAiCache(req.nextUrl.searchParams.get("task") ?? undefined));
