import { z } from "zod";
import { readJson, route } from "@/server/http";
import { evaluateSentence } from "@/server/ai/services";

const schema = z.object({
  sentence: z.string().trim().min(1).max(2000),
  target: z.string().trim().min(1).max(120),
  meaningVi: z.string().max(400).default(""),
  task: z.string().max(400).default("Write an original sentence using the target vocabulary."),
});

export const POST = route(async (req) => evaluateSentence(await readJson(req, schema)));
