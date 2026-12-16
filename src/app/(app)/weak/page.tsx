import { Bot, Flame, HeartPulse, Sparkles } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { EmptyState, PageContainer, PageHeader, Section, StatTile } from "@/components/common/page";
import { WeakPracticeButton } from "@/components/practice/weak-actions";
import { CefrBadge } from "@/components/vocab/primitives";
import { prisma } from "@/server/db";
import { getSettings } from "@/server/settings/service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Weak words" };

function daysAgo(days: number) {
  return new Date(Date.now() - days * 86_400_000);
}

async function loadWeakWords() {
  const since = daysAgo(30);
  return Promise.all([
    prisma.vocabularyProgress.findMany({
      where: { isWeak: true, vocabulary: { contentStatus: { not: "ARCHIVED" } } },
      orderBy: { weakScore: "desc" },
      include: {
        vocabulary: {
          select: {
            id: true,
            headword: true,
            cefr: true,
            cefrEstimated: true,
            senses: { take: 1, orderBy: { order: "asc" }, select: { meaningVi: true } },
            usageNotes: { where: { kind: "CONFUSED_WITH" }, select: { label: true } },
          },
        },
      },
    }),
    prisma.vocabularyProgress.count({ where: { recoveredAt: { gte: since } } }),
    prisma.exerciseAttempt.findMany({
      where: { isCorrect: false, vocabulary: { progress: { is: { isWeak: true } } } },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { vocabularyId: true, exerciseType: true, userAnswer: true, expectedAnswer: true, createdAt: true },
    }),
  ]);
}

export default async function WeakWordsPage() {
  const settings = await getSettings();
  const [weak, recovered, mistakes] = await loadWeakWords();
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
            const confused = w.vocabulary.usageNotes.map((u) => u.label);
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
                {ms.length > 0 && (
                  <div className="mt-3 text-[12.5px]">
                    <div className="font-medium">Recent mistakes</div>
                    <ul className="text-muted-foreground mt-1 space-y-0.5">
                      {ms.slice(0, 3).map((m, i) => (
                        <li key={i}>
                          “{m.userAnswer}” → <span className="text-foreground">{m.expectedAnswer}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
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
