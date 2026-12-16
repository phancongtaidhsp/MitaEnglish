import { ArrowRight, Brain, CalendarClock, Clock, Flame, Layers, Sparkles, Target, Trophy, TriangleAlert, Zap } from "lucide-react";
import Link from "next/link";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { EmptyState, PageContainer, PageHeader, Section, StatTile } from "@/components/common/page";
import { DashboardCharts } from "@/components/app/dashboard-charts";
import { WeeklyGoalCard } from "@/components/stats/records";
import { CefrBadge } from "@/components/vocab/primitives";
import { requirePageUser } from "@/server/auth/current-user";
import { getDashboard } from "@/server/stats/service";
import { formatDuration } from "@/lib/time";

export const dynamic = "force-dynamic";
export const metadata = { title: "Dashboard" };

function ProgressRing({ percent }: { percent: number }) {
  const r = 34;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative size-[88px] shrink-0">
      <svg viewBox="0 0 80 80" className="size-full -rotate-90" aria-hidden>
        <circle cx="40" cy="40" r={r} className="stroke-muted fill-none" strokeWidth="7" />
        <circle
          cx="40"
          cy="40"
          r={r}
          className="stroke-primary fill-none transition-all duration-700"
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - percent / 100)}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="tabular text-xl font-semibold">{percent}%</span>
        <span className="text-muted-foreground text-[10.5px]">today</span>
      </div>
    </div>
  );
}

export default async function DashboardPage() {
  const user = await requirePageUser();
  const d = await getDashboard(user.id);
  const t = d.todayProgress;
  const rec = d.recommendation;
  const isNewLearner = d.totals.learned === 0;
  const dateLabel = new Date(`${d.today}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });

  return (
    <PageContainer>
      <PageHeader
        eyebrow={dateLabel}
        title={d.greeting}
        description={
          isNewLearner
            ? "Welcome to VocabFlow. Your first session takes about 30 minutes and starts with 10 carefully chosen words."
            : undefined
        }
        actions={
          <Button asChild size="lg" className="h-10 px-4">
            <Link href={rec.href}>
              {rec.kind === "resume" ? "Resume session" : "Continue Learning"} <ArrowRight />
            </Link>
          </Button>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
        <section className="bg-card relative overflow-hidden rounded-2xl border p-5 sm:p-6">
          <div className="from-primary/70 via-primary/30 absolute inset-x-0 top-0 h-1 bg-gradient-to-r to-transparent" aria-hidden />
          <div className="flex items-start gap-5">
            <ProgressRing percent={t.percent} />
            <div className="min-w-0 flex-1">
              <div className="text-primary flex items-center gap-1.5 text-[12.5px] font-medium">
                <Sparkles className="size-3.5" /> Recommended next
              </div>
              <h2 className="mt-1 text-lg font-semibold tracking-tight text-balance">{rec.title}</h2>
              <p className="text-muted-foreground mt-1 text-[14px]">{rec.description}</p>
              <Button asChild variant="outline" size="sm" className="mt-3">
                <Link href={rec.href}>
                  {rec.cta} <ArrowRight />
                </Link>
              </Button>
              {rec.secondary && (
                <div className="border-status-weak/30 bg-status-weak/5 mt-3 rounded-lg border px-3 py-2 text-[13px]">
                  <div className="flex items-center gap-1.5 font-medium">
                    <TriangleAlert className="text-status-weak size-3.5 shrink-0" /> Also: {rec.secondary.title}
                  </div>
                  <p className="text-muted-foreground mt-0.5 text-[12.5px]">{rec.secondary.description}</p>
                  <Link
                    href={rec.secondary.href}
                    className="text-primary mt-1 inline-flex items-center gap-1 text-[12.5px] hover:underline"
                  >
                    {rec.secondary.cta} <ArrowRight className="size-3" />
                  </Link>
                </div>
              )}
            </div>
          </div>
          <dl className="mt-6 grid grid-cols-2 gap-x-4 gap-y-3 border-t pt-5 sm:grid-cols-4">
            {[
              {
                label: "New words",
                value: `${t.newWords}/${t.newTarget}`,
                hint: t.newRemaining ? `${t.newRemaining} remaining` : "goal met",
              },
              {
                label: "Due reviews",
                value: t.dueReviews,
                hint: t.overdue ? `${t.overdue} overdue` : t.learning ? `${t.learning} in learning` : "on track",
              },
              { label: "Reviews done", value: t.completedReviews, hint: "today" },
              { label: "Study time", value: formatDuration(t.studyMs), hint: `goal ${t.dailyMinutes} min` },
            ].map((s) => (
              <div key={s.label}>
                <dt className="text-muted-foreground text-[12.5px]">{s.label}</dt>
                <dd className="tabular mt-0.5 text-[19px] font-semibold">{s.value}</dd>
                <dd className={cn("text-[12px]", s.label === "Due reviews" && t.overdue ? "text-warning" : "text-muted-foreground")}>
                  {s.hint}
                </dd>
              </div>
            ))}
          </dl>
          {t.planNotes.length > 0 && (
            <p className="bg-muted/70 text-muted-foreground mt-4 rounded-lg px-3 py-2 text-[12.5px]">{t.planNotes.join(" ")}</p>
          )}
        </section>

        <div className="grid grid-cols-2 gap-3">
          <StatTile
            icon={Flame}
            tone="warning"
            label="Current streak"
            value={`${d.streak.current} day${d.streak.current === 1 ? "" : "s"}`}
            hint={`Longest: ${d.streak.longest}`}
          />
          <StatTile
            icon={Layers}
            tone="primary"
            label="Total vocabulary"
            value={d.totals.vocabulary}
            hint={`${d.totals.learned} learned`}
          />
          <StatTile icon={Zap} tone="success" label="Active vocabulary" value={d.totals.active} hint={`${d.totals.mastered} mastered`} />
          <StatTile
            icon={TriangleAlert}
            tone="weak"
            label="Weak words"
            value={d.totals.weak}
            hint={
              d.totals.weak ? (
                <Link className="text-primary hover:underline" href="/weak">
                  Practise them
                </Link>
              ) : (
                "none right now"
              )
            }
          />
          <div className="col-span-2">
            <StatTile
              icon={Brain}
              tone="primary"
              label="Estimated memory retention (model)"
              value={d.retention.estimated !== null ? `${Math.round(d.retention.estimated * 100)}%` : "—"}
              hint={
                d.retention.estimated !== null
                  ? `FSRS-estimated recall probability across ${d.retention.sample} review cards — not observed accuracy.`
                  : `Needs at least 10 cards in long-term review (currently ${d.retention.sample}).`
              }
            />
          </div>
        </div>
      </div>

      {d.gamification && (
        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <section className="bg-card flex min-w-0 flex-col justify-start gap-3 rounded-2xl border p-4 text-[13.5px] sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <span className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
                <Trophy className="text-primary size-4" /> Level {d.gamification.level}
              </span>
              <span className="text-muted-foreground tabular">
                {d.gamification.xp.toLocaleString("en-US")} XP total · +{d.gamification.xpToday} today
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="bg-muted h-2 flex-1 overflow-hidden rounded-full">
                <span className="bg-primary block h-full rounded-full" style={{ width: `${Math.round(d.gamification.progress * 100)}%` }} />
              </span>
              <span className="tabular text-muted-foreground shrink-0">
                {d.gamification.xp - d.gamification.current}/{d.gamification.next - d.gamification.current} XP
              </span>
            </div>
            <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              {d.achievements.length > 0 ? (
                <span>
                  Latest badge: <span className="text-foreground font-medium">{d.achievements[0]!.name}</span>
                </span>
              ) : (
                <span>No badges yet — your first session unlocks one.</span>
              )}
              <Link href="/stats" className="text-primary hover:underline">
                Records &amp; calendar
              </Link>
            </div>
          </section>
          {d.weeklyGoal && <WeeklyGoalCard goal={d.weeklyGoal} />}
        </div>
      )}

      <DashboardCharts data={d} />

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1fr]">
        <Section
          title="Recently learned"
          description="Your newest words"
          actions={
            <Button asChild variant="ghost" size="sm">
              <Link href="/library?sort=introduced">View all</Link>
            </Button>
          }
        >
          {d.recent.length === 0 ? (
            <EmptyState
              icon={Target}
              title="No words learned yet"
              description="Start today's session to meet your first words."
              action={
                <Button asChild size="sm">
                  <Link href="/learn">Start learning</Link>
                </Button>
              }
            />
          ) : (
            <ul className="divide-y">
              {d.recent.map((r) => (
                <li key={r.id}>
                  <Link href={`/library/${r.id}`} className="hover:bg-muted/60 -mx-2 flex items-center gap-3 rounded-lg px-2 py-2.5">
                    <span className="headword text-[17px] font-medium">{r.headword}</span>
                    <CefrBadge cefr={r.cefr} />
                    <span className="text-muted-foreground ml-auto max-w-[55%] truncate text-right text-[13px]" lang="vi">
                      {r.meaningVi}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="Plan your time" description="Today's workload at a glance">
          <ul className="space-y-3 text-[14px]">
            <li className="flex items-center gap-3">
              <CalendarClock className="text-muted-foreground size-4 shrink-0" />
              <span>
                About <span className="font-semibold">{t.estimatedMinutes} min</span> to finish today&apos;s plan ({t.dailyMinutes} min
                goal).
              </span>
            </li>
            <li className="flex items-center gap-3">
              <Clock className="text-muted-foreground size-4 shrink-0" />
              <span>
                Tomorrow: <span className="tabular font-semibold">{d.forecast[1]?.count ?? 0}</span> reviews forecast.
              </span>
            </li>
            <li className="flex items-center gap-3">
              <Layers className="text-muted-foreground size-4 shrink-0" />
              <span>
                Next 7 days: <span className="tabular font-semibold">{d.forecast.slice(0, 7).reduce((n, f) => n + f.count, 0)}</span>{" "}
                reviews.
              </span>
            </li>
          </ul>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button asChild size="sm">
              <Link href="/learn">Today&apos;s Learning</Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href="/review">Review only</Link>
            </Button>
            <Button asChild size="sm" variant="ghost">
              <Link href="/roadmap">Roadmap</Link>
            </Button>
          </div>
        </Section>
      </div>
    </PageContainer>
  );
}
