import { z } from "zod";
import { prisma, withWriteLock } from "@/server/db";
import { conflict, notFound } from "@/server/errors";

/** Learner-defined collections of vocabulary entries. Deleting a collection never deletes its entries. */

export const collectionInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(300).optional(),
});

export const collectionUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    description: z.string().trim().max(300).nullable().optional(),
  })
  .refine((v) => v.name !== undefined || v.description !== undefined, { message: "Nothing to update" });

/** The user's own collection (404 for anyone else's). */
async function findOwnCollection(userId: string, id: string) {
  const existing = await prisma.collection.findFirst({ where: { id, userId }, include: { _count: { select: { items: true } } } });
  if (!existing) throw notFound("Collection");
  return existing;
}

export async function listCollections(userId: string) {
  return prisma.collection.findMany({ where: { userId }, orderBy: { name: "asc" }, include: { _count: { select: { items: true } } } });
}

async function assertNameFree(userId: string, name: string, exceptId?: string) {
  const clash = await prisma.collection.findUnique({ where: { userId_name: { userId, name } }, select: { id: true } });
  if (clash && clash.id !== exceptId) throw conflict(`A collection named "${name}" already exists`, { existingId: clash.id });
}

export async function createCollection(userId: string, input: z.input<typeof collectionInputSchema>) {
  const data = collectionInputSchema.parse(input);
  return withWriteLock(async () => {
    await assertNameFree(userId, data.name);
    return prisma.collection.create({ data: { ...data, userId } });
  });
}

export async function updateCollection(userId: string, id: string, input: z.input<typeof collectionUpdateSchema>) {
  const data = collectionUpdateSchema.parse(input);
  return withWriteLock(async () => {
    await findOwnCollection(userId, id);
    if (data.name !== undefined) await assertNameFree(userId, data.name, id);
    return prisma.collection.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.description !== undefined ? { description: data.description || null } : {}),
      },
    });
  });
}

/** Delete a collection; its vocabulary entries stay in the library. */
export async function deleteCollection(userId: string, id: string) {
  return withWriteLock(async () => {
    const existing = await findOwnCollection(userId, id);
    await prisma.collection.delete({ where: { id } });
    return { id, name: existing.name, removedItems: existing._count.items };
  });
}

export async function removeFromCollection(userId: string, id: string, vocabularyIds: string[]) {
  return withWriteLock(async () => {
    await findOwnCollection(userId, id);
    const result = await prisma.collectionItem.deleteMany({ where: { collectionId: id, vocabularyId: { in: vocabularyIds } } });
    return { removed: result.count };
  });
}
