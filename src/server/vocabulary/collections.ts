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

export async function listCollections() {
  return prisma.collection.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { items: true } } } });
}

async function assertNameFree(name: string, exceptId?: string) {
  const clash = await prisma.collection.findUnique({ where: { name }, select: { id: true } });
  if (clash && clash.id !== exceptId) throw conflict(`A collection named "${name}" already exists`, { existingId: clash.id });
}

export async function createCollection(input: z.input<typeof collectionInputSchema>) {
  const data = collectionInputSchema.parse(input);
  return withWriteLock(async () => {
    await assertNameFree(data.name);
    return prisma.collection.create({ data });
  });
}

export async function updateCollection(id: string, input: z.input<typeof collectionUpdateSchema>) {
  const data = collectionUpdateSchema.parse(input);
  return withWriteLock(async () => {
    const existing = await prisma.collection.findUnique({ where: { id }, select: { id: true } });
    if (!existing) throw notFound("Collection");
    if (data.name !== undefined) await assertNameFree(data.name, id);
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
export async function deleteCollection(id: string) {
  return withWriteLock(async () => {
    const existing = await prisma.collection.findUnique({ where: { id }, include: { _count: { select: { items: true } } } });
    if (!existing) throw notFound("Collection");
    await prisma.collection.delete({ where: { id } });
    return { id, name: existing.name, removedItems: existing._count.items };
  });
}

export async function removeFromCollection(id: string, vocabularyIds: string[]) {
  return withWriteLock(async () => {
    const existing = await prisma.collection.findUnique({ where: { id }, select: { id: true } });
    if (!existing) throw notFound("Collection");
    const result = await prisma.collectionItem.deleteMany({ where: { collectionId: id, vocabularyId: { in: vocabularyIds } } });
    return { removed: result.count };
  });
}
