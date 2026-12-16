import { z } from "zod";
import { prisma, withWriteLock } from "@/server/db";
import { readJson, route } from "@/server/http";

export const GET = route(async () => ({
  collections: await prisma.collection.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { items: true } } } }),
}));

const schema = z.object({ name: z.string().trim().min(1).max(60), description: z.string().trim().max(300).optional() });

export const POST = route(async (req) => {
  const body = await readJson(req, schema);
  return withWriteLock(() => prisma.collection.create({ data: body }));
});
