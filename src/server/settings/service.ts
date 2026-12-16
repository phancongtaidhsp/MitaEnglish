import { prisma, withWriteLock } from "@/server/db";
import { appSettingsSchema, DEFAULT_PROFILE, profileSchema, type AppSettings, type LearnerProfile } from "@/lib/settings-schema";

const APP_KEY = "app";

/** Read settings; invalid or missing values fall back to defaults field by field. */
export async function getSettings(): Promise<AppSettings> {
  const row = await prisma.setting.findUnique({ where: { key: APP_KEY } });
  const stored = (row?.value ?? {}) as Record<string, unknown>;
  const parsed = appSettingsSchema.safeParse(stored);
  if (parsed.success) return parsed.data;
  // Drop only the invalid keys so one bad value never resets everything.
  const cleaned = { ...stored };
  for (const issue of parsed.error.issues) {
    const top = issue.path[0];
    if (typeof top === "string") delete cleaned[top];
  }
  return appSettingsSchema.parse(cleaned);
}

export async function updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  return withWriteLock(async () => {
    const current = await getSettings();
    const next = appSettingsSchema.parse({
      ...current,
      ...patch,
      classification: { ...current.classification, ...(patch.classification ?? {}) },
    });
    await prisma.setting.upsert({
      where: { key: APP_KEY },
      create: { key: APP_KEY, value: next },
      update: { value: next },
    });
    return next;
  });
}

export async function getProfile(): Promise<LearnerProfile> {
  const row = await prisma.userProfile.findUnique({ where: { id: 1 } });
  if (!row) return DEFAULT_PROFILE;
  const parsed = profileSchema.safeParse({
    ...row,
    technicalInterests: row.technicalInterests,
    personalInterests: row.personalInterests,
    preferredTopics: row.preferredTopics,
  });
  return parsed.success ? parsed.data : DEFAULT_PROFILE;
}

export async function updateProfile(input: LearnerProfile): Promise<LearnerProfile> {
  const data = profileSchema.parse(input);
  return withWriteLock(async () => {
    await prisma.userProfile.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
    return data;
  });
}

export async function ensureProfile(): Promise<void> {
  await prisma.userProfile.upsert({
    where: { id: 1 },
    create: { id: 1, ...DEFAULT_PROFILE },
    update: {},
  });
}
