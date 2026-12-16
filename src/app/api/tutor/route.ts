import { z } from "zod";
import { readJson, route } from "@/server/http";
import { listConversations, sendTutorMessage } from "@/server/ai/tutor";
import { TUTOR_TASKS } from "@/server/ai/prompts";

export const GET = route(async () => ({ conversations: await listConversations() }));

const schema = z.object({
  conversationId: z.string().nullable().optional(),
  message: z.string().trim().min(1).max(6000),
  task: z.enum(Object.keys(TUTOR_TASKS) as [keyof typeof TUTOR_TASKS, ...(keyof typeof TUTOR_TASKS)[]]).optional(),
  vocabularyIds: z.array(z.string()).max(10).optional(),
});

export const POST = route(async (req) => sendTutorMessage(await readJson(req, schema)));
