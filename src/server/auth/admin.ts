import "server-only";
import { randomInt } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { prisma, withWriteLock } from "@/server/db";
import { conflict, notFound } from "@/server/errors";
import { hashPassword } from "./password";
import type { Role } from "./types";
import { containsText } from "@/server/db-text";

export const ADMIN_PAGE_SIZE = 20;
const TEMP_PASSWORD_LENGTH = 16;
/** No look-alike characters (0/O, 1/l/I), so the password can be read out or typed from a screen. */
const TEMP_PASSWORD_ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** What administrators see about a user. Never contains the password hash or sessions. */
export interface AdminUserRow {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  aiAccess: boolean;
  createdAt: Date;
  lastLoginAt: Date | null;
  disabled: boolean;
  hasPassword: boolean;
  hasGoogle: boolean;
  emailVerified: boolean;
}

const rowSelect = {
  id: true,
  email: true,
  name: true,
  role: true,
  aiAccess: true,
  createdAt: true,
  lastLoginAt: true,
  disabledAt: true,
  claimedAt: true,
  passwordHash: true,
  emailVerified: true,
  oauthAccounts: { where: { provider: "google" }, select: { id: true } },
} satisfies Prisma.UserSelect;

type SelectedUser = Prisma.UserGetPayload<{ select: typeof rowSelect }>;

function toRow(u: SelectedUser): AdminUserRow {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role as Role,
    aiAccess: u.aiAccess,
    createdAt: u.createdAt,
    lastLoginAt: u.lastLoginAt,
    disabled: u.disabledAt !== null,
    hasPassword: u.passwordHash !== null,
    hasGoogle: u.oauthAccounts.length > 0,
    emailVerified: u.emailVerified !== null,
  };
}

/**
 * Only claimed accounts exist for administrators: the unclaimed legacy owner (the only user with
 * `claimedAt = null`) is hidden until the operator claims it with the setup code.
 */
const claimed = { claimedAt: { not: null } } satisfies Prisma.UserWhereInput;

/** Users for the admin table, oldest first, `ADMIN_PAGE_SIZE` per page; `q` matches email or name. */
export async function listUsers(query: { q?: string; page?: number }): Promise<{ users: AdminUserRow[]; total: number }> {
  const q = query.q?.trim();
  const page = Math.max(1, Math.floor(query.page ?? 1));
  const where: Prisma.UserWhereInput = {
    ...claimed,
    ...(q ? { OR: [{ email: containsText(q.toLowerCase()) }, { name: containsText(q) }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.user.findMany({
      where,
      select: rowSelect,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      skip: (page - 1) * ADMIN_PAGE_SIZE,
      take: ADMIN_PAGE_SIZE,
    }),
    prisma.user.count({ where }),
  ]);
  return { users: rows.map(toRow), total };
}

export interface AdminUserPatch {
  role?: Role;
  aiAccess?: boolean;
  disabled?: boolean;
}

const isActiveAdmin = (u: { role: string; disabledAt: Date | null; claimedAt: Date | null }) =>
  u.role === "ADMIN" && u.disabledAt === null && u.claimedAt !== null;

/**
 * Change a user's role, AI access or disabled state. Throws 404 for an unknown or unclaimed user
 * and 409 when the change would leave no enabled, claimed ADMIN (an admin may demote or disable
 * themselves only while another one remains). Disabling signs the user out everywhere.
 * `adminId` is the acting administrator (authorization is done by `adminRoute`).
 */
export async function updateUser(_adminId: string, userId: string, patch: AdminUserPatch): Promise<AdminUserRow> {
  return withWriteLock(async () => {
    const current = await prisma.user.findFirst({ where: { id: userId, ...claimed }, select: rowSelect });
    if (!current) throw notFound("User");

    const disabledAt = patch.disabled === undefined ? current.disabledAt : patch.disabled ? (current.disabledAt ?? new Date()) : null;
    const role = patch.role ?? (current.role as Role);
    if (isActiveAdmin(current) && !isActiveAdmin({ role, disabledAt, claimedAt: current.claimedAt })) {
      const others = await prisma.user.count({
        where: { id: { not: userId }, role: "ADMIN", disabledAt: null, ...claimed },
      });
      if (others === 0) throw conflict("At least one active administrator must remain.");
    }

    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.user.update({
        where: { id: userId },
        data: { role, disabledAt, ...(patch.aiAccess === undefined ? {} : { aiAccess: patch.aiAccess }) },
        select: rowSelect,
      });
      // Same effect as `invalidateUserSessions`, inside the transaction so both changes land together.
      if (patch.disabled === true) await tx.authSession.deleteMany({ where: { userId } });
      return row;
    });
    return toRow(updated);
  });
}

function temporaryPassword(): string {
  let out = "";
  for (let i = 0; i < TEMP_PASSWORD_LENGTH; i++) out += TEMP_PASSWORD_ALPHABET[randomInt(TEMP_PASSWORD_ALPHABET.length)];
  return out;
}

/**
 * Replace the user's password with a random 16-character temporary one, sign them out everywhere
 * and cancel their emailed reset links. The plaintext is returned once and never stored or logged.
 */
export async function adminResetPassword(_adminId: string, userId: string): Promise<{ temporaryPassword: string }> {
  const exists = await prisma.user.findFirst({ where: { id: userId, ...claimed }, select: { id: true } });
  if (!exists) throw notFound("User");
  const password = temporaryPassword();
  // scrypt is slow: hash before taking the write lock.
  const passwordHash = await hashPassword(password);
  await withWriteLock(() =>
    prisma.$transaction(async (tx) => {
      const { count } = await tx.user.updateMany({ where: { id: userId, ...claimed }, data: { passwordHash } });
      if (count === 0) throw notFound("User");
      // Same effect as `invalidateUserSessions`, atomically with the new hash.
      await tx.authSession.deleteMany({ where: { userId } });
      await tx.emailToken.deleteMany({ where: { userId, purpose: "RESET_PASSWORD" } });
    }),
  );
  return { temporaryPassword: password };
}
