import { route } from "@/server/http";
import { listSavedQuizzes } from "@/server/ai/services";

/** Quizzes created from tutor conversations, stored as reusable exercises (no AI call). */
export const GET = route(async (_req, _params, user) => ({ quizzes: await listSavedQuizzes(user.id, 30) }));
