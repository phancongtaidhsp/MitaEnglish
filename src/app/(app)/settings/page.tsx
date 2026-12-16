import { PageContainer, PageHeader } from "@/components/common/page";
import { SettingsView } from "@/components/settings/settings-view";
import { getAiConfig } from "@/server/ai/config";
import { spentUsd } from "@/server/ai/runtime";
import { listSafetyBackups } from "@/server/backup/service";
import { prisma } from "@/server/db";
import { getProfile, getSettings } from "@/server/settings/service";
import { ACHIEVEMENTS } from "@/lib/gamification";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const [settings, profile, ai, spent, unlocked] = await Promise.all([
    getSettings(),
    getProfile(),
    getAiConfig(),
    spentUsd(),
    prisma.userAchievement.findMany(),
  ]);
  const achievements = ACHIEVEMENTS.map((a) => ({
    ...a,
    unlockedAt: unlocked.find((u) => u.achievementKey === a.key)?.unlockedAt.toISOString() ?? null,
  }));
  return (
    <PageContainer>
      <PageHeader
        title="Settings"
        description="Everything is stored locally in SQLite. API keys are read from the server environment only and never shown or exported."
      />
      <SettingsView
        settings={settings}
        profile={profile}
        ai={{
          enabled: ai.enabled,
          reason: ai.reason,
          provider: ai.provider,
          hasKey: ai.hasKey,
          envModel: process.env.OPENAI_MODEL ?? "",
          envBaseUrl: process.env.OPENAI_BASE_URL ?? "",
          effectiveModel: ai.model,
          effectiveBaseUrl: ai.baseUrl,
          dailyBudgetUsd: ai.dailyBudgetUsd,
          monthlyBudgetUsd: ai.monthlyBudgetUsd,
          spentToday: spent.today,
          spentMonth: spent.month,
        }}
        achievements={achievements}
        safetyBackups={listSafetyBackups().slice(0, 5)}
      />
    </PageContainer>
  );
}
