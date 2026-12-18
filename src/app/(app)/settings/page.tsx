import { PageContainer, PageHeader } from "@/components/common/page";
import { SettingsView } from "@/components/settings/settings-view";
import { getAiConfig } from "@/server/ai/config";
import { canUseAi, requirePageUser } from "@/server/auth/current-user";
import { listSafetyBackups } from "@/server/backup/service";
import { prisma } from "@/server/db";
import { getProfile, getSettings } from "@/server/settings/service";
import { ACHIEVEMENTS } from "@/lib/gamification";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const user = await requirePageUser();
  const [settings, profile, ai, unlocked] = await Promise.all([
    getSettings(user.id),
    getProfile(user.id),
    getAiConfig(user),
    prisma.userAchievement.findMany({ where: { userId: user.id } }),
  ]);
  const achievements = ACHIEVEMENTS.map((a) => ({
    ...a,
    unlockedAt: unlocked.find((u) => u.achievementKey === a.key)?.unlockedAt.toISOString() ?? null,
  }));
  return (
    <PageContainer>
      <PageHeader
        title="Settings"
        description="These settings apply to your account only. API keys are read from the server environment and are never shown or exported."
      />
      <SettingsView
        settings={settings}
        profile={profile}
        ai={{ enabled: ai.enabled, reason: ai.reason, allowed: canUseAi(user), provider: ai.provider, model: ai.model }}
        achievements={achievements}
        safetyBackups={(await listSafetyBackups(user.id)).slice(0, 5)}
      />
    </PageContainer>
  );
}
