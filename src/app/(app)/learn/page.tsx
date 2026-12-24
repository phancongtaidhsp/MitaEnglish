import { ChevronRight, Flag, SpellCheck } from "lucide-react";
import Link from "next/link";
import { PageContainer, PageHeader, Section } from "@/components/common/page";
import { DailyStart } from "@/components/learn/start-session";
import { Progress } from "@/components/ui/progress";
import { requirePageUser } from "@/server/auth/current-user";
import { getGrammarOverview } from "@/server/grammar/service";
import { getLearningJourney, listLearningDays } from "@/server/progress/journey";
import { getResumableSession, planDailySession } from "@/server/session/service";
import { formatDayKey } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata = { title: "Today's Learning" };

const pct = (part: number, whole: number) => (whole > 0 ? Math.min(100, (part / whole) * 100) : 0);
/** "0.2%" for a start under 1%, whole numbers otherwise. */
const pctLabel = (part: number, whole: number) => {
  const v = pct(part, whole);
  return `${v > 0 && v < 1 ? v.toFixed(1) : Math.floor(v)}%`;
};
const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

export default async function LearnPage() {
  const user = await requirePageUser();
  const [plan, resumable, journey, days, grammar] = await Promise.all([
    planDailySession(user.id),
    getResumableSession(user.id),
    getLearningJourney(user),
    listLearningDays(user),
    getGrammarOverview(user.id),
  ]);
  const hasWork = plan.newCount > 0 || plan.reviewCount > 0;
  const resumeDaily = resumable?.type === "DAILY" ? resumable : null;
  const goalDone = journey.dailyTarget > 0 && journey.learnedToday >= journey.dailyTarget;

  return (
    <PageContainer size="narrow">
      <PageHeader title="Today's Learning" description={`Goal: ${journey.dailyTarget} new words a day. You can change it in Settings.`} />

      <div className="space-y-4">
        <Section title="Today">
          <div className="flex items-baseline justify-between gap-3">
            <div className="text-[15px]">
              <span className="tabular text-3xl font-semibold">{journey.learnedToday}</span>
              <span className="text-muted-foreground"> / {journey.dailyTarget} new words</span>
            </div>
            <span className="text-muted-foreground tabular text-[13px]">{pctLabel(journey.learnedToday, journey.dailyTarget)}</span>
          </div>
          <Progress value={pct(journey.learnedToday, journey.dailyTarget)} className="mt-3 h-2" />
          <p className="text-muted-foreground mt-3 text-[13.5px]">
            {resumeDaily
              ? "Your session is in progress."
              : hasWork
                ? `Today's session: ${plural(plan.newCount, "new word")} and ${plural(plan.reviewCount, "review")}.`
                : goalDone
                  ? "Daily goal reached. Learn extra words if you like, or come back tomorrow."
                  : "Nothing left to learn or review today."}
          </p>
          <div className="mt-4">
            <DailyStart resumeId={resumeDaily?.id ?? null} hasWork={hasWork} />
          </div>
          {resumable && resumable.type !== "DAILY" && (
            <p className="text-muted-foreground mt-3 text-[13px]">
              Paused:{" "}
              <Link className="text-primary font-medium hover:underline" href={`/session/${resumable.id}`}>
                {resumable.title}
              </Link>
            </p>
          )}
        </Section>

        {grammar.next && (
          <Link
            href={`/grammar/${grammar.next.key}`}
            className="bg-card hover:bg-muted/50 flex items-center gap-3 rounded-2xl border p-4 transition-colors sm:p-5"
          >
            <SpellCheck className="text-primary size-5 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="text-[14.5px] font-medium">
                {grammar.next.state === "NEW" ? "Grammar: next lesson" : "Grammar: time to review"}
              </div>
              <div className="text-muted-foreground truncate text-[13.5px]">{grammar.next.titleVi}</div>
            </div>
            <ChevronRight className="text-muted-foreground size-4 shrink-0" />
          </Link>
        )}

        <Section title="Your journey" description="Every word in the library, learned day by day.">
          <div className="flex items-baseline justify-between gap-3">
            <div className="text-[15px]">
              <span className="tabular text-3xl font-semibold">{journey.learned.toLocaleString("en-US")}</span>
              <span className="text-muted-foreground"> / {journey.total.toLocaleString("en-US")} words learned</span>
            </div>
            <span className="text-muted-foreground tabular text-[13px]">{pctLabel(journey.learned, journey.total)}</span>
          </div>
          <Progress value={pct(journey.learned, journey.total)} className="mt-3 h-2" />
          <p className="text-muted-foreground mt-3 flex items-center gap-1.5 text-[13.5px]">
            <Flag className="size-3.5 shrink-0" />
            {journey.remaining === 0
              ? "You have learned every word in the library."
              : journey.daysLeft !== null
                ? `${journey.remaining.toLocaleString("en-US")} to go: about ${plural(journey.daysLeft, "day")} at ${journey.dailyTarget} words a day.`
                : `${journey.remaining.toLocaleString("en-US")} to go.`}
          </p>
        </Section>

        <Section title="Learning history" description="Open a day to see and review the words you learned.">
          {days.length === 0 ? (
            <p className="text-muted-foreground text-[14px]">The words you learn will appear here, grouped by day.</p>
          ) : (
            <ul className="-mx-2">
              {days.map((d) => (
                <li key={d.dayKey}>
                  <Link
                    href={`/learn/day/${d.dayKey}`}
                    className="hover:bg-muted/70 flex items-center gap-3 rounded-xl px-2 py-2.5 transition-colors"
                  >
                    <div className="w-28 shrink-0">
                      <div className="text-[14px] font-medium">{formatDayKey(d.dayKey)}</div>
                      <div className="text-muted-foreground tabular text-[12.5px]">{plural(d.count, "word")}</div>
                    </div>
                    <div className="text-muted-foreground min-w-0 flex-1 truncate text-[13.5px]">
                      {d.preview.join(", ")}
                      {d.count > d.preview.length ? ", …" : ""}
                    </div>
                    <ChevronRight className="text-muted-foreground size-4 shrink-0" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </PageContainer>
  );
}
