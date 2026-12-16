import {
  BookOpenCheck,
  Brain,
  Compass,
  Layers,
  MessageSquareText,
  PenLine,
  RotateCcw,
  Sparkles,
  Target,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { PageContainer, PageHeader, Section } from "@/components/common/page";
import { DailyStart, TopicStartButton } from "@/components/learn/start-session";
import { requirePageUser } from "@/server/auth/current-user";
import { getRoadmap } from "@/server/roadmap/service";
import { getResumableSession, planDailySession } from "@/server/session/service";
import { getSettings } from "@/server/settings/service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Today's Learning" };

const STEPS = [
  { icon: RotateCcw, title: "Warm-up", text: "Revisit recent mistakes and newly learned words." },
  { icon: Layers, title: "Spaced repetition", text: "Overdue reviews first, then cards due today (FSRS)." },
  { icon: Sparkles, title: "New vocabulary", text: "Meet new words in small groups with full details." },
  { icon: Brain, title: "Immediate recall", text: "Multiple choice, fill-in-the-blank, collocations." },
  { icon: BookOpenCheck, title: "Context practice", text: "Natural sentences, short readings, synonyms." },
  { icon: PenLine, title: "Active production", text: "Recall in English, translate, write and speak." },
  { icon: TriangleAlert, title: "Mistake review", text: "Retry what went wrong with different questions." },
  { icon: Target, title: "Summary", text: "Accuracy, XP, weak words and your next reviews." },
];

export default async function LearnPage() {
  const user = await requirePageUser();
  const [plan, resumable, settings, roadmap] = await Promise.all([
    planDailySession(user.id),
    getResumableSession(user.id),
    getSettings(user.id),
    getRoadmap(user.id),
  ]);
  const hasWork = plan.newCount > 0 || plan.reviewCount > 0;
  const resumeDaily = resumable?.type === "DAILY" ? resumable : null;
  return (
    <PageContainer>
      <PageHeader
        title="Today's Learning"
        description="A guided ~30-minute session that balances reviews, new words and active practice."
      />
      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
        <Section title={resumeDaily ? "You have a session in progress" : hasWork ? "Ready when you are" : "You're all caught up"}>
          <div className="mb-5 grid grid-cols-3 gap-3">
            {[
              { label: "Reviews due", value: plan.reviewCount },
              { label: "New words", value: plan.newCount, hint: `target ${plan.newTarget}, ${plan.learnedToday} done today` },
              { label: "Estimated", value: `${plan.estimatedMinutes} min` },
            ].map((s) => (
              <div key={s.label} className="bg-muted/60 rounded-xl px-3 py-3">
                <div className="text-muted-foreground text-[12.5px]">{s.label}</div>
                <div className="tabular text-xl font-semibold">{s.value}</div>
                {s.hint && <div className="text-muted-foreground text-[11.5px]">{s.hint}</div>}
              </div>
            ))}
          </div>
          {plan.notes.length > 0 && (
            <p className="bg-warning/10 text-warning mb-4 rounded-lg px-3 py-2 text-[13px]">{plan.notes.join(" ")}</p>
          )}
          {!hasWork && !resumeDaily && (
            <p className="text-muted-foreground mb-4 text-[14px]">
              Daily goal complete. You can learn extra words, practise, or come back tomorrow — your reviews are scheduled for the best
              moment to remember.
            </p>
          )}
          <DailyStart defaultMinutes={settings.dailyMinutes} resumeId={resumeDaily?.id ?? null} hasWork={hasWork} />
          {resumable && resumable.type !== "DAILY" && (
            <p className="text-muted-foreground mt-4 text-[13px]">
              Paused:{" "}
              <Link className="text-primary font-medium hover:underline" href={`/session/${resumable.id}`}>
                {resumable.title}
              </Link>
            </p>
          )}
        </Section>

        <Section title="How a session works" description="Optional AI and speaking tasks can always be skipped.">
          <ol className="space-y-2.5">
            {STEPS.map((s, i) => (
              <li key={s.title} className="flex gap-3">
                <span className="bg-accent text-accent-foreground mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold">
                  {i + 1}
                </span>
                <div>
                  <div className="text-[14px] font-medium">{s.title}</div>
                  <div className="text-muted-foreground text-[13px]">{s.text}</div>
                </div>
              </li>
            ))}
          </ol>
        </Section>
      </div>

      <Section className="mt-4" title="Learn by topic" description="Focus a short session on one roadmap area.">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {roadmap.categories
            .filter((c) => c.enabled)
            .map((c) => (
              <div key={c.key} className="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-3">
                <div className="min-w-0">
                  <div className="truncate text-[14px] font-medium">{c.name}</div>
                  <div className="text-muted-foreground text-[12.5px]">{c.availableNew} new available</div>
                </div>
                {c.availableNew > 0 ? (
                  <TopicStartButton categoryKey={c.key} label="Start" />
                ) : (
                  <span className="text-muted-foreground text-[12px]">Done</span>
                )}
              </div>
            ))}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button asChild variant="ghost" size="sm">
            <Link href="/roadmap/placement">
              <Compass /> Take the placement check
            </Link>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link href="/practice">
              <MessageSquareText /> Go to the Practice Center
            </Link>
          </Button>
        </div>
      </Section>
    </PageContainer>
  );
}
