import { Bot, Flame, HeartPulse, Sparkles } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { EmptyState, PageContainer, PageHeader, Section, StatTile } from "@/components/common/page";
import { WeakPracticeButton } from "@/components/practice/weak-actions";
import { AudioButton, CefrBadge, Highlighted } from "@/components/vocab/primitives";
import { formatDate } from "@/lib/format";
import { isRecalled } from "@/server/srs/fsrs";
import { requirePageUser } from "@/server/auth/current-user";
import { prisma } from "@/server/db";
import { refreshProgressIfStale } from "@/server/progress/refresh";
import { getSettings } from "@/server/settings/service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Weak words" };

function daysSince(d: Date) {
  return Math.max(0, Math.round((Date.now() - d.getTime()) / 86_400_000));
}

function daysAgo(days: number) {
  return new Date(Date.now() - days * 86_400_000);
}

async function loadWeakWords(userId: string) {
  const since = daysAgo(30);
  const weak = await prisma.vocabularyProgress.findMany({
    where: { userId, isWeak: true, vocabulary: { contentStatus: { not: "ARCHIVED" } } },
    orderBy: { weakScore: "desc" },
    include: {
      vocabulary: {
        select: {
          id: true,
          headword: true,
          cefr: true,
          cefrEstimated: true,
          mnemonic: true,
          senses: {
            take: 1,
            orderBy: { order: "asc" },
            select: {
              meaningVi: true,
              definitionEn: true,
              // Additional examples: the daily/IELTS ones, which the learning screen shows after the workplace ones.
              examples: {
                where: { kind: { in: ["DAILY", "GENERAL", "IELTS_SPEAKING", "IELTS_WRITING"] } },
                orderBy: { order: "desc" },
                take: 2,
                select: { en: true, vi: true, highlights: true, kind: true },
              },
            },
          },
          usageNotes: {
            where: { kind: { in: ["CONFUSED_WITH", "COMMON_MISTAKE"] } },
            orderBy: { order: "asc" },
            select: { kind: true, label: true, value: true, explanation: true },
          },
        },
      },
    },
  });
  const ids = weak.map((w) => w.vocabularyId);
  const [recovered, mistakes, confusions, reviews] = await Promise.all([
    prisma.vocabularyProgress.count({ where: { userId, recoveredAt: { gte: since } } }),
    prisma.exerciseAttempt.findMany({
      where: { userId, isCorrect: false, vocabularyId: { in: ids } },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { vocabularyId: true, exerciseType: true, userAnswer: true, expectedAnswer: true, createdAt: true },
    }),
    // Confusions recorded from the learner's own answers (a wrong choice that is another library word).
    prisma.exerciseAttempt.findMany({
      where: { userId, vocabularyId: { in: ids }, confusedWithId: { not: null } },
      select: {
        vocabularyId: true,
        confusedWith: { select: { id: true, headword: true, senses: { take: 1, orderBy: { order: "asc" }, select: { meaningVi: true } } } },
      },
    }),
    prisma.reviewLog.findMany({
      where: { userId, vocabularyId: { in: ids } },
      orderBy: { reviewedAt: "desc" },
      take: 400,
      select: { vocabularyId: true, rating: true, reviewedAt: true },
    }),
  ]);
  const outcomes = await prisma.exerciseAttempt.findMany({
    where: { userId, vocabularyId: { in: ids }, isCorrect: { not: null } },
    orderBy: { createdAt: "desc" },
    take: 400,
    select: { vocabularyId: true, isCorrect: true, createdAt: true },
  });
  return { weak, recovered, mistakes, confusions, reviews, outcomes };
}

/** Last answers for one word, oldest → newest (reviews: Hard or better counts as recalled). */
function recentTrend(
  id: string,
  reviews: { vocabularyId: string; rating: number; reviewedAt: Date }[],
  outcomes: { vocabularyId: string | null; isCorrect: boolean | null; createdAt: Date }[],
): boolean[] {
  return [
    ...reviews.filter((r) => r.vocabularyId === id).map((r) => ({ at: r.reviewedAt.getTime(), ok: isRecalled(r.rating) })),
    ...outcomes.filter((o) => o.vocabularyId === id).map((o) => ({ at: o.createdAt.getTime(), ok: o.isCorrect === true })),
  ]
    .sort((a, b) => a.at - b.at)
    .slice(-12)
    .map((x) => x.ok);
}

export default async function WeakWordsPage() {
  // Retrievability decays with time: refresh the weak flags once per learning day before showing them.
  const user = await requirePageUser();
  await refreshProgressIfStale(user.id);
  const settings = await getSettings(user.id);
  const tz = settings.timezone;
  const { weak, recovered, mistakes, confusions, reviews, outcomes } = await loadWeakWords(user.id);
  const mistakesByVocab = new Map<string, typeof mistakes>();
  for (const m of mistakes) mistakesByVocab.set(m.vocabularyId!, [...(mistakesByVocab.get(m.vocabularyId!) ?? []), m]);

  return (
    <PageContainer>
      <PageHeader
        title="Weak words"
        description={`Words flagged by repeated mistakes, lapses, low accuracy, hints, slow recall, FSRS difficulty, low retrievability or confusion (threshold ${settings.classification.weakScoreThreshold}/100, configurable in Settings).`}
        actions={weak.length > 0 ? <WeakPracticeButton /> : null}
      />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatTile icon={Flame} tone="weak" label="Weak now" value={weak.length} />
        <StatTile icon={HeartPulse} tone="success" label="Recovered (30 days)" value={recovered} />
        <StatTile
          icon={Sparkles}
          tone="primary"
          label="Average weak score"
          value={weak.length ? Math.round(weak.reduce((n, w) => n + w.weakScore, 0) / weak.length) : "—"}
        />
      </div>
      {weak.length === 0 ? (
        <EmptyState
          className="mt-4"
          icon={HeartPulse}
          title="No weak words"
          description="When a word keeps causing trouble it appears here with the reasons and targeted practice."
        />
      ) : (
        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          {weak.map((w) => {
            const ms = mistakesByVocab.get(w.vocabularyId) ?? [];
            const authoredConfusions = w.vocabulary.usageNotes.filter((u) => u.kind === "CONFUSED_WITH");
            const recorded = [
              ...new Map(
                confusions
                  .filter((c) => c.vocabularyId === w.vocabularyId && c.confusedWith)
                  .map((c) => [c.confusedWith!.id, c.confusedWith!]),
              ).values(),
            ];
            const confused = [...new Set([...recorded.map((r) => r.headword), ...authoredConfusions.map((u) => u.label)])];
            const commonMistakes = w.vocabulary.usageNotes.filter((u) => u.kind === "COMMON_MISTAKE");
            const sense = w.vocabulary.senses[0];
            const trend = recentTrend(w.vocabularyId, reviews, outcomes);
            const weakDays = w.weakSince ? daysSince(w.weakSince) : null;
            return (
              <Section key={w.vocabularyId} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <Link href={`/library/${w.vocabulary.id}`} className="headword hover:text-primary text-xl font-medium">
                      {w.vocabulary.headword}
                    </Link>
                    <span className="ml-2 align-middle">
                      <CefrBadge cefr={w.vocabulary.cefr} estimated={w.vocabulary.cefrEstimated} />
                    </span>
                    <p className="text-muted-foreground mt-0.5 text-[13.5px]" lang="vi">
                      {w.vocabulary.senses[0]?.meaningVi}
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-status-weak tabular text-lg font-semibold">{Math.round(w.weakScore)}</div>
                    <div className="text-muted-foreground text-[11px]">weak score</div>
                  </div>
                </div>
                <ul className="mt-3 flex flex-wrap gap-1.5">
                  {(w.weakReasons as string[]).map((r) => (
                    <li key={r} className="bg-status-weak/8 text-status-weak rounded-full px-2.5 py-0.5 text-[12px]">
                      {r}
                    </li>
                  ))}
                </ul>
                <div className="mt-3 grid grid-cols-3 gap-2 text-center text-[12px]">
                  <div className="bg-muted/60 rounded-lg py-1.5">
                    <div className="tabular font-semibold">{w.lapses}</div>lapses
                  </div>
                  <div className="bg-muted/60 rounded-lg py-1.5">
                    <div className="tabular font-semibold">
                      {w.recognitionAccuracy !== null ? `${Math.round(w.recognitionAccuracy * 100)}%` : "—"}
                    </div>
                    recognition
                  </div>
                  <div className="bg-muted/60 rounded-lg py-1.5">
                    <div className="tabular font-semibold">
                      {w.productionAccuracy !== null ? `${Math.round(w.productionAccuracy * 100)}%` : "—"}
                    </div>
                    production
                  </div>
                </div>
                {trend.length > 0 && (
                  <div className="mt-3 text-[12px]">
                    <div className="text-muted-foreground flex items-center justify-between">
                      <span>Last {trend.length} answers (oldest → newest)</span>
                      {weakDays !== null && (
                        <span>weak for {weakDays === 0 ? "less than a day" : `${weakDays} day${weakDays === 1 ? "" : "s"}`}</span>
                      )}
                    </div>
                    <div
                      className="mt-1 flex gap-1"
                      role="img"
                      aria-label={`${trend.filter(Boolean).length} of ${trend.length} recent answers correct`}
                    >
                      {trend.map((ok, i) => (
                        <span
                          key={i}
                          className={ok ? "bg-success/70 h-2 flex-1 rounded-full" : "bg-status-weak/70 h-2 flex-1 rounded-full"}
                        />
                      ))}
                    </div>
                  </div>
                )}
                {ms.length > 0 && (
                  <div className="mt-3 text-[12.5px]">
                    <div className="font-medium">Mistake history</div>
                    <ul className="text-muted-foreground mt-1 space-y-0.5">
                      {ms.slice(0, 4).map((m, i) => (
                        <li key={i}>
                          <span className="tabular">{formatDate(m.createdAt, tz, { day: "numeric", month: "short" })}</span> · “
                          {m.userAnswer}” → <span className="text-foreground">{m.expectedAnswer}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <details className="group mt-3 rounded-xl border px-3 py-2 text-[13px]">
                  <summary className="cursor-pointer font-medium select-none">Study it differently</summary>
                  <div className="mt-2 space-y-3">
                    {sense && (
                      <div>
                        <div className="text-muted-foreground text-[11.5px] font-medium tracking-wide uppercase">In plain English</div>
                        <p className="mt-0.5">{sense.definitionEn}</p>
                      </div>
                    )}
                    {w.vocabulary.mnemonic && (
                      <div>
                        <div className="text-muted-foreground text-[11.5px] font-medium tracking-wide uppercase">Memory tip</div>
                        <p className="mt-0.5" lang="vi">
                          {w.vocabulary.mnemonic}
                        </p>
                      </div>
                    )}
                    {sense && sense.examples.length > 0 && (
                      <div>
                        <div className="text-muted-foreground text-[11.5px] font-medium tracking-wide uppercase">More examples</div>
                        <ul className="mt-1 space-y-1.5">
                          {sense.examples.map((e, i) => (
                            <li key={i}>
                              <Highlighted text={e.en} highlights={e.highlights as string[]} />{" "}
                              <AudioButton text={e.en} label="Play example" className="align-middle" />
                              <p className="text-muted-foreground text-[12.5px]" lang="vi">
                                {e.vi}
                              </p>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {commonMistakes.length > 0 && (
                      <div>
                        <div className="text-muted-foreground text-[11.5px] font-medium tracking-wide uppercase">Common mistake</div>
                        {commonMistakes.slice(0, 2).map((c, i) => (
                          <p key={i} className="mt-0.5">
                            <span className="text-status-weak line-through">{c.label}</span> → <span>{c.value}</span>
                            {c.explanation && (
                              <span className="text-muted-foreground block text-[12.5px]" lang="vi">
                                {c.explanation}
                              </span>
                            )}
                          </p>
                        ))}
                      </div>
                    )}
                    {(recorded.length > 0 || authoredConfusions.length > 0) && (
                      <div>
                        <div className="text-muted-foreground text-[11.5px] font-medium tracking-wide uppercase">
                          Don&apos;t confuse with
                        </div>
                        <ul className="mt-0.5 space-y-0.5">
                          {recorded.map((r) => (
                            <li key={r.id}>
                              <Link href={`/library/${r.id}`} className="font-medium hover:underline">
                                {r.headword}
                              </Link>{" "}
                              <span className="text-muted-foreground" lang="vi">
                                — {r.senses[0]?.meaningVi} (you chose it by mistake)
                              </span>
                            </li>
                          ))}
                          {authoredConfusions.map((u, i) => (
                            <li key={i}>
                              <span className="font-medium">{u.label}</span>
                              {u.explanation && (
                                <span className="text-muted-foreground" lang="vi">
                                  {" "}
                                  — {u.explanation}
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </details>
                <div className="mt-3 flex flex-wrap gap-2">
                  <WeakPracticeButton ids={[w.vocabularyId]} label="Practise" size="sm" />
                  <Button asChild size="sm" variant="outline">
                    <Link
                      href={`/tutor?task=explain&v=${w.vocabularyId}&q=${encodeURIComponent(`Giải thích lại "${w.vocabulary.headword}" theo cách khác, với ví dụ mới.`)}`}
                    >
                      <Bot /> Alternative explanation
                    </Link>
                  </Button>
                  {confused.length > 0 && (
                    <Button asChild size="sm" variant="ghost">
                      <Link
                        href={`/tutor?task=compare&v=${w.vocabularyId}&q=${encodeURIComponent(`${w.vocabulary.headword} vs ${confused.join(", ")}`)}`}
                      >
                        Compare with {confused[0]}
                      </Link>
                    </Button>
                  )}
                </div>
              </Section>
            );
          })}
        </div>
      )}
    </PageContainer>
  );
}
