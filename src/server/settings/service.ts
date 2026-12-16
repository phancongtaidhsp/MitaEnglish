import { prisma, withWriteLock } from "@/server/db";
import { DEFAULT_PROFILE, profileSchema, userSettingsSchema, type LearnerProfile, type UserSettings } from "@/lib/settings-schema";

const APP_KEY = "app";

/** Read a user's settings; invalid or missing values fall back to defaults field by field. */
export async function getSettings(userId: string): Promise<UserSettings> {
  const row = await prisma.setting.findUnique({ where: { userId_key: { userId, key: APP_KEY } } });
  const stored = (row?.value ?? {}) as Record<string, unknown>;
  const parsed = userSettingsSchema.safeParse(stored);
  if (parsed.success) return parsed.data;
  // Drop only the invalid keys so one bad value never resets everything.
  const cleaned = { ...stored };
  for (const issue of parsed.error.issues) {
    const top = issue.path[0];
    if (typeof top === "string") delete cleaned[top];
  }
  return userSettingsSchema.parse(cleaned);
}

export async function updateSettings(userId: string, patch: Partial<UserSettings>): Promise<UserSettings> {
  return withWriteLock(async () => {
    const current = await getSettings(userId);
    const next = userSettingsSchema.parse({
      ...current,
      ...patch,
      classification: { ...current.classification, ...(patch.classification ?? {}) },
    });
    await prisma.setting.upsert({
      where: { userId_key: { userId, key: APP_KEY } },
      create: { userId, key: APP_KEY, value: next },
      update: { value: next },
    });
    return next;
  });
}

export async function getProfile(userId: string): Promise<LearnerProfile> {
  const row = await prisma.userProfile.findUnique({ where: { userId } });
  if (!row) return DEFAULT_PROFILE;
  const parsed = profileSchema.safeParse(row);
  return parsed.success ? parsed.data : DEFAULT_PROFILE;
}

export async function updateProfile(userId: string, input: LearnerProfile): Promise<LearnerProfile> {
  const data = profileSchema.parse(input);
  return withWriteLock(async () => {
    await prisma.userProfile.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    return data;
  });
}

export async function ensureProfile(userId: string): Promise<void> {
  await withWriteLock(async () => {
    await prisma.userProfile.upsert({ where: { userId }, create: { userId, ...DEFAULT_PROFILE }, update: {} });
  });
}
