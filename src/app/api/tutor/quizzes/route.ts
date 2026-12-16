import { route } from "@/server/http";
import { listSavedQuizzes } from "@/server/ai/services";

/** Quizzes created from tutor conversations, stored as reusable exercises (no AI call). */
export const GET = route(async () => ({ quizzes: await listSavedQuizzes(30) }));
