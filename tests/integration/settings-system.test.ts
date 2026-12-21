import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { ensureUserDefaults } from "@/server/auth/defaults";
import { getAiConfig } from "@/server/ai/config";
import { getClientPreferences } from "@/server/preferences";
import { getProfile, getSettings, updateProfile, updateSettings } from "@/server/settings/service";
import { getSystemSettings, updateSystemSettings } from "@/server/settings/system";
import { DEFAULT_PROFILE, systemSettingsSchema, userSettingsSchema } from "@/lib/settings-schema";
import { GET as getSettingsRoute, PUT as putSettingsRoute } from "@/app/api/settings/route";
import { GET as getProfileRoute, PUT as putProfileRoute } from "@/app/api/profile/route";
import { authedRequest, createTestUser, LEGACY_OWNER_ID, resetDatabase } from "./helpers";

const ctx = { params: Promise.resolve({}) };
const SYSTEM_KEYS = [
  "aiProvider",
  "aiModel",
  "aiBaseUrl",
  "aiInputPricePerMTok",
  "aiOutputPricePerMTok",
  "aiDailyBudgetUsd",
  "aiMonthlyBudgetUsd",
  "aiMaxOutputTokens",
  "aiTimeoutSeconds",
];

beforeEach(async () => {
  process.env.AI_PROVIDER = "mock";
  await resetDatabase();
});

describe("schemas", () => {
  it("splits system AI keys out of user settings", () => {
    const user = userSettingsSchema.parse({});
    for (const k of SYSTEM_KEYS) expect(user).not.toHaveProperty(k);
    expect(user.aiEnabled).toBe(true);
    expect(Object.keys(systemSettingsSchema.parse({})).sort()).toEqual([...SYSTEM_KEYS].sort());
  });
});

describe("per-user settings and profile", () => {
  it("keeps settings, timezone and profile independent per user", async () => {
    const a = await createTestUser();
    const b = await createTestUser();
    await ensureUserDefaults(a.id);
    await ensureUserDefaults(b.id);
    await updateSettings(a.id, { timezone: "Europe/London", dailyNewTarget: 3 });
    await updateProfile(a.id, { ...DEFAULT_PROFILE, displayName: "Alice" });
    expect((await getSettings(a.id)).timezone).toBe("Europe/London");
    expect((await getSettings(b.id)).timezone).toBe("Asia/Ho_Chi_Minh");
    expect((await getSettings(b.id)).dailyNewTarget).toBe(30);
    expect((await getProfile(a.id)).displayName).toBe("Alice");
    expect((await getProfile(b.id)).displayName).toBe("Learner");
  });

  it("serves GET/PUT /api/settings and /api/profile for the signed-in user only", async () => {
    const a = await createTestUser();
    const b = await createTestUser();
    const put = await putSettingsRoute(authedRequest(a, "PUT", "/api/settings", { dailyNewTarget: 4 }), ctx);
    expect(put.status).toBe(200);
    const getA = await (await getSettingsRoute(authedRequest(a, "GET", "/api/settings"), ctx)).json();
    const getB = await (await getSettingsRoute(authedRequest(b, "GET", "/api/settings"), ctx)).json();
    expect(getA.dailyNewTarget).toBe(4);
    expect(getB.dailyNewTarget).toBe(30);
    const pp = await putProfileRoute(authedRequest(a, "PUT", "/api/profile", { ...DEFAULT_PROFILE, displayName: "Zed" }), ctx);
    expect(pp.status).toBe(200);
    expect((await (await getProfileRoute(authedRequest(a, "GET", "/api/profile"), ctx)).json()).displayName).toBe("Zed");
    expect((await (await getProfileRoute(authedRequest(b, "GET", "/api/profile"), ctx)).json()).displayName).toBe("Learner");
  });

  it("PUT /api/settings cannot set system keys, learning paths or the active path", async () => {
    const u = await createTestUser();
    const before = await getSystemSettings();
    const res = await putSettingsRoute(
      authedRequest(u, "PUT", "/api/settings", {
        aiDailyBudgetUsd: 999,
        aiModel: "evil",
        learningPaths: [{ id: "p", name: "P", steps: [] }],
        activePathId: "p",
        dailyNewTarget: 5,
      }),
      ctx,
    );
    expect(res.status).toBe(200);
    expect(await getSystemSettings()).toEqual(before);
    const s = await getSettings(u.id);
    expect(s.dailyNewTarget).toBe(5);
    expect(s.learningPaths).toEqual([]);
    expect(s.activePathId).toBeNull();
    expect(s).not.toHaveProperty("aiDailyBudgetUsd");
  });
});

describe("system settings", () => {
  it("seeds once from the legacy owner's old AI keys, then never again", async () => {
    await prisma.setting.upsert({
      where: { userId_key: { userId: LEGACY_OWNER_ID, key: "app" } },
      create: { userId: LEGACY_OWNER_ID, key: "app", value: { aiModel: "legacy-model", aiDailyBudgetUsd: 2.5, dailyNewTarget: 7 } },
      update: {},
    });
    const first = await getSystemSettings();
    expect(first.aiModel).toBe("legacy-model");
    expect(first.aiDailyBudgetUsd).toBe(2.5);
    expect(await prisma.systemSetting.count({ where: { key: "ai" } })).toBe(1);
    // Changing the legacy row afterwards has no effect: the row exists.
    await prisma.setting.update({
      where: { userId_key: { userId: LEGACY_OWNER_ID, key: "app" } },
      data: { value: { aiModel: "other" } },
    });
    expect((await getSystemSettings()).aiModel).toBe("legacy-model");
  });

  it("writes defaults when the legacy owner has no AI keys", async () => {
    const s = await getSystemSettings();
    expect(s).toEqual(systemSettingsSchema.parse({}));
    expect(await prisma.systemSetting.count({ where: { key: "ai" } })).toBe(1);
  });

  it("keeps both of two concurrent patches touching different keys", async () => {
    await Promise.all([updateSystemSettings({ aiModel: "m-conc" }), updateSystemSettings({ aiDailyBudgetUsd: 4 })]);
    expect(await getSystemSettings()).toMatchObject({ aiModel: "m-conc", aiDailyBudgetUsd: 4 });
  });

  it("updateSystemSettings merges a patch", async () => {
    await updateSystemSettings({ aiModel: "m1", aiMonthlyBudgetUsd: 10 });
    const s = await updateSystemSettings({ aiDailyBudgetUsd: 1 });
    expect(s).toMatchObject({ aiModel: "m1", aiMonthlyBudgetUsd: 10, aiDailyBudgetUsd: 1 });
    expect(await getSystemSettings()).toEqual(s);
  });
});

describe("AI config", () => {
  it("is disabled for a USER without aiAccess and enabled for an ADMIN (mock provider)", async () => {
    const admin = await createTestUser({ role: "ADMIN" });
    const plain = await createTestUser();
    const granted = await createTestUser({ aiAccess: true });
    for (const u of [admin, plain, granted]) await ensureUserDefaults(u.id);

    const denied = await getAiConfig(plain);
    expect(denied.enabled).toBe(false);
    expect(denied.reason).toBe("Your account has not been granted AI access.");
    expect((await getAiConfig(admin)).enabled).toBe(true);
    expect((await getAiConfig(granted)).enabled).toBe(true);
    // System view ignores the actor.
    expect((await getAiConfig()).enabled).toBe(true);
  });

  it("also requires the user's own aiEnabled switch, reflected in client preferences", async () => {
    const admin = await createTestUser({ role: "ADMIN" });
    await ensureUserDefaults(admin.id);
    expect((await getClientPreferences(admin)).aiEnabled).toBe(true);
    await updateSettings(admin.id, { aiEnabled: false });
    const cfg = await getAiConfig(admin);
    expect(cfg.enabled).toBe(false);
    expect(cfg.reason).toBe("AI features are turned off in Settings.");
    expect((await getClientPreferences(admin)).aiEnabled).toBe(false);
    const plain = await createTestUser();
    expect((await getClientPreferences(plain)).aiEnabled).toBe(false);
  });

  it("uses system settings for model and budgets", async () => {
    await updateSystemSettings({ aiModel: "sys-model", aiDailyBudgetUsd: 3 });
    const cfg = await getAiConfig();
    expect(cfg.model).toBe("sys-model");
    expect(cfg.dailyBudgetUsd).toBe(3);
  });
});
