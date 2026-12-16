import { PageContainer, PageHeader } from "@/components/common/page";
import { MonthCalendarView } from "@/components/stats/month-calendar";
import { PersonalRecords, WeeklyGoalCard } from "@/components/stats/records";
import { StatsView } from "@/components/stats/stats-view";
import { requirePageUser } from "@/server/auth/current-user";
import { getSettings } from "@/server/settings/service";
import { getMonthCalendar, getPersonalRecords, getStatistics, getWeeklyGoal, resolveRange } from "@/server/stats/service";
import { dayKey } from "@/lib/time";

export const dynamic = "force-dynamic";
export const metadata = { title: "Statistics" };

export default async function StatsPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; from?: string; to?: string; month?: string }>;
}) {
  const user = await requirePageUser();
  const sp = await searchParams;
  const settings = await getSettings(user.id);
  const now = new Date();
  const range = resolveRange(sp.range, sp.from, sp.to, dayKey(now, settings.timezone));
  const [stats, calendar, records, weeklyGoal] = await Promise.all([
    getStatistics(user.id, range, now),
    getMonthCalendar(user.id, sp.month, now),
    getPersonalRecords(user.id, now),
    getWeeklyGoal(user.id, now),
  ]);
  return (
    <PageContainer size="wide">
      <PageHeader
        title="Statistics"
        description="Observed results from your reviews and practice, kept separate from model-estimated retention."
      />
      <StatsView stats={JSON.parse(JSON.stringify(stats))} preset={range.preset}>
        {/* All-time overview: independent of the selected range. */}
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
          <MonthCalendarView initial={calendar} />
          <div className="grid min-w-0 content-start gap-4">
            {weeklyGoal && <WeeklyGoalCard goal={weeklyGoal} />}
            <PersonalRecords records={records} />
          </div>
        </div>
      </StatsView>
    </PageContainer>
  );
}
