import { route } from "@/server/http";
import { generateConversationQuiz } from "@/server/ai/tutor";

/** Create a reusable quiz (stored as the user's exercises) from one of their tutor conversations. */
export const POST = route<{ id: string }>(async (_req, { id }, user) => ({ questions: await generateConversationQuiz(user, id, 5) }));
