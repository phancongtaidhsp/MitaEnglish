import { AppShell, type ShellStats } from "@/components/app/app-shell";
import { PreferencesProvider } from "@/components/preferences";
import { prisma } from "@/server/db";
import { getClientPreferences } from "@/server/preferences";
import { activeDayKeys, computeStreaks } from "@/server/progress/service";
import { getSettings } from "@/server/settings/service";
import { getReviewQueue } from "@/server/srs/review-service";
import { levelFromXp } from "@/lib/gamification";
import { dayKey } from "@/lib/time";

export const dynamic = "force-dynamic";

async function shellStats(): Promise<ShellStats> {
  const settings = await getSettings();
  const [queue, weak, days, xp] = await Promise.all([
    getReviewQueue(),
    prisma.vocabularyProgress.count({ where: { isWeak: true, vocabulary: { contentStatus: { not: "ARCHIVED" } } } }),
    activeDayKeys(),
    prisma.xpEvent.aggregate({ _sum: { amount: true } }),
  ]);
  const level = levelFromXp(xp._sum.amount ?? 0);
  return {
    due: queue.summary.total,
    weak,
    streak: computeStreaks(days, dayKey(new Date(), settings.timezone)).current,
    level: settings.gamification ? level.level : null,
    xpProgress: settings.gamification ? level.progress : null,
  };
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [prefs, stats] = await Promise.all([getClientPreferences(), shellStats()]);
  return (
    <PreferencesProvider value={prefs}>
      <AppShell stats={stats}>{children}</AppShell>
    </PreferencesProvider>
  );
}
