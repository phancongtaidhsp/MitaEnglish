import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "./db-factory";

const globalForPrisma = globalThis as unknown as { __vocabflowPrisma?: PrismaClient };

/** Shared Prisma client (cached across hot reloads in development). */
export const prisma: PrismaClient = globalForPrisma.__vocabflowPrisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.__vocabflowPrisma = prisma;

export { closeWriteLockConnection, withWriteLock } from "./write-lock";
export type { PrismaClient };
