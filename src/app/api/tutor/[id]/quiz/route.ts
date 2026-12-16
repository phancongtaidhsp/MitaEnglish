import { route } from "@/server/http";
import { getConversation } from "@/server/ai/tutor";
import { generateQuizFromText } from "@/server/ai/services";

/** Create a reusable quiz (stored as exercises) from a tutor conversation. */
export const POST = route<{ id: string }>(async (_req, { id }) => {
  const c = await getConversation(id);
  const text = c.messages.map((m) => `${m.role.toUpperCase()}: ${m.content}`).join("\n\n");
  return { questions: await generateQuizFromText(text, 5) };
});
