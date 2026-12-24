import { AppShell, type ShellStats, type ShellUser } from "@/components/app/app-shell";
import { ConfirmEmailBanner } from "@/components/auth/confirm-email-banner";
import { PreferencesProvider } from "@/components/preferences";
import { requirePageUser } from "@/server/auth/current-user";
import type { AuthUser } from "@/server/auth/types";
import { prisma } from "@/server/db";
import { emailEnabled } from "@/server/email/config";
import { countGrammarDue } from "@/server/grammar/service";
import { getClientPreferences } from "@/server/preferences";
import { activeDayKeys, computeStreaks } from "@/server/progress/service";
import { getSettings } from "@/server/settings/service";
import { getReviewQueue } from "@/server/srs/review-service";
import { levelFromXp } from "@/lib/gamification";
import { dayKey } from "@/lib/time";

export const dynamic = "force-dynamic";

async function shellStats(userId: string): Promise<ShellStats> {
  const settings = await getSettings(userId);
  const today = dayKey(new Date(), settings.timezone);
  const [queue, weak, grammar, days, xp] = await Promise.all([
    getReviewQueue(userId),
    prisma.vocabularyProgress.count({ where: { userId, isWeak: true, vocabulary: { contentStatus: { not: "ARCHIVED" } } } }),
    countGrammarDue(userId, today),
    activeDayKeys(userId),
    prisma.xpEvent.aggregate({ where: { userId }, _sum: { amount: true } }),
  ]);
  const level = levelFromXp(xp._sum.amount ?? 0);
  return {
    due: queue.summary.total,
    weak,
    grammar,
    streak: computeStreaks(days, today).current,
    level: settings.gamification ? level.level : null,
    xpProgress: settings.gamification ? level.progress : null,
  };
}

function shellUser(user: AuthUser): ShellUser {
  return { name: user.name, email: user.email, image: user.image, isAdmin: user.role === "ADMIN" };
}

/**
 * The layout needs the user for the shell (stats, user menu). It does not protect the pages:
 * every page calls `requirePageUser()` itself, because layouts and pages render independently.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser();
  const [prefs, stats] = await Promise.all([getClientPreferences(user), shellStats(user.id)]);
  return (
    <PreferencesProvider value={prefs}>
      <AppShell stats={stats} user={shellUser(user)}>
        {!user.emailVerified && emailEnabled() && <ConfirmEmailBanner email={user.email} />}
        {children}
      </AppShell>
    </PreferencesProvider>
  );
}
