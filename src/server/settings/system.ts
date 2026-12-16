import { prisma, withWriteLock } from "@/server/db";
import { SYSTEM_SETTING_KEYS, systemSettingsSchema, type SystemSettings } from "@/lib/settings-schema";
import { LEGACY_OWNER_ID } from "@/server/auth/constants";

const AI_KEY = "ai";

/** Parse stored JSON; drop only invalid keys so one bad value never resets everything. */
function parseSystem(stored: Record<string, unknown>): SystemSettings {
  const parsed = systemSettingsSchema.safeParse(stored);
  if (parsed.success) return parsed.data;
  const cleaned = { ...stored };
  for (const issue of parsed.error.issues) {
    const top = issue.path[0];
    if (typeof top === "string") delete cleaned[top];
  }
  return systemSettingsSchema.parse(cleaned);
}

/**
 * System-wide AI settings. When the `ai` row is missing it is created once: from the legacy owner's
 * old per-user AI keys if any are present, otherwise from defaults. An existing row is never re-seeded.
 */
export async function getSystemSettings(): Promise<SystemSettings> {
  const row = await prisma.systemSetting.findUnique({ where: { key: AI_KEY } });
  if (row) return parseSystem((row.value ?? {}) as Record<string, unknown>);
  return withWriteLock(async () => {
    const again = await prisma.systemSetting.findUnique({ where: { key: AI_KEY } });
    if (again) return parseSystem((again.value ?? {}) as Record<string, unknown>);
    const legacy = await prisma.setting.findUnique({ where: { userId_key: { userId: LEGACY_OWNER_ID, key: "app" } } });
    const old = (legacy?.value ?? {}) as Record<string, unknown>;
    const picked: Record<string, unknown> = {};
    for (const k of SYSTEM_SETTING_KEYS) if (k in old) picked[k] = old[k];
    const seeded = parseSystem(picked);
    await prisma.systemSetting.create({ data: { key: AI_KEY, value: seeded } });
    return seeded;
  });
}

export async function updateSystemSettings(patch: Partial<SystemSettings>): Promise<SystemSettings> {
  return withWriteLock(async () => {
    const current = await getSystemSettings();
    const next = systemSettingsSchema.parse({ ...current, ...patch });
    await prisma.systemSetting.upsert({
      where: { key: AI_KEY },
      create: { key: AI_KEY, value: next },
      update: { value: next },
    });
    return next;
  });
}
