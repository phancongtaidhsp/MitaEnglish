import { ArrowRight, Layers } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { EmptyState, PageContainer, PageHeader, Section, StatTile } from "@/components/common/page";
import { ReviewForecastChart } from "@/components/app/review-forecast";
import { getReviewForecast, getReviewQueue } from "@/server/srs/review-service";
import { requirePageUser } from "@/server/auth/current-user";
import { prisma } from "@/server/db";
import { getSettings } from "@/server/settings/service";
import { dayKey } from "@/lib/time";

export const dynamic = "force-dynamic";
export const metadata = { title: "Review" };

export default async function ReviewPage() {
  const user = await requirePageUser();
  const settings = await getSettings(user.id);
  const [queue, forecast, today, leeches] = await Promise.all([
    getReviewQueue(user.id),
    getReviewForecast(user.id, 30),
    prisma.dailyProgress.findUnique({ where: { userId_dayKey: { userId: user.id, dayKey: dayKey(new Date(), settings.timezone) } } }),
    prisma.flashcard.count({ where: { userId: user.id, isLeech: true, suspended: false } }),
  ]);
  const s = queue.summary;
  return (
    <PageContainer>
      <PageHeader
        title="Review"
        description="Spaced repetition with FSRS: rate how well you remembered and the scheduler picks the best time to see each card again."
        actions={
          s.total > 0 ? (
            <Button asChild size="lg">
              <Link href="/review/session">
                Start review ({s.total}) <ArrowRight />
              </Link>
            </Button>
          ) : null
        }
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatTile label="Overdue" value={s.overdue} tone={s.overdue ? "warning" : undefined} />
        <StatTile label="Due today" value={s.dueToday} />
        <StatTile label="In learning steps" value={s.learning} />
        <StatTile label="Done today" value={today?.reviews ?? 0} hint={`limit ${settings.dailyReviewLimit}/day`} />
        <StatTile label="Leeches" value={leeches} tone={leeches ? "weak" : undefined} hint="cards that keep lapsing" />
      </div>
      {s.buriedSiblings > 0 && (
        <p className="text-muted-foreground mt-3 text-[13px]">
          {s.buriedSiblings} sibling card{s.buriedSiblings === 1 ? " is" : "s are"} held back until tomorrow so recognition and production
          cards of the same word never reveal each other.
        </p>
      )}
      {s.total === 0 && (
        <EmptyState
          className="mt-4"
          icon={Layers}
          title="No reviews due"
          description="Cards appear here when they are due. Learn new words in Today's Learning to build your deck."
          action={
            <Button asChild size="sm">
              <Link href="/learn">Today&apos;s Learning</Link>
            </Button>
          }
        />
      )}
      <Section className="mt-4" title="Review forecast" description="Cards due per day over the next 30 days">
        <ReviewForecastChart data={forecast} />
      </Section>
      <Section className="mt-4" title="Keyboard shortcuts">
        <ul className="grid gap-2 text-[14px] sm:grid-cols-2">
          <li>
            <b>Space</b> — reveal answer
          </li>
          <li>
            <b>1 / 2 / 3 / 4</b> — Again / Hard / Good / Easy
          </li>
          <li>
            <b>P</b> — play pronunciation
          </li>
          <li>
            <b>Ctrl/⌘ + Z</b> — undo last answer
          </li>
        </ul>
      </Section>
    </PageContainer>
  );
}
