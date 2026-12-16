import { PageContainer, PageHeader, Section } from "@/components/common/page";
import { PracticeCenter } from "@/components/practice/practice-center";
import type { Prisma } from "@/generated/prisma/client";
import { requirePageUser } from "@/server/auth/current-user";
import { prisma } from "@/server/db";
import { readableVocabularyWhere } from "@/server/vocabulary/access";
import { getSettings } from "@/server/settings/service";
import { formatDuration } from "@/lib/time";
import Link from "next/link";

export const dynamic = "force-dynamic";
export const metadata = { title: "Practice" };

export default async function PracticePage({ searchParams }: { searchParams: Promise<{ ids?: string; mode?: string }> }) {
  const user = await requirePageUser();
  const sp = await searchParams;
  // Same pool as the practice service: READY entries this learner can read.
  const ready: Prisma.VocabularyWhereInput = { AND: [{ contentStatus: "READY" }, readableVocabularyWhere(user)] };
  const [counts, history, recentLearned, settings] = await Promise.all([
    Promise.all([
      prisma.vocabularyProgress.count({ where: { userId: user.id, introducedAt: { not: null }, vocabulary: ready } }),
      prisma.vocabularyProgress.count({ where: { userId: user.id, isWeak: true, vocabulary: ready } }),
      prisma.vocabularyProgress.count({ where: { userId: user.id, isFavorite: true, vocabulary: ready } }),
      prisma.vocabulary.count({ where: ready }),
    ]),
    prisma.learningSession.findMany({
      where: { userId: user.id, type: { in: ["PRACTICE", "WEAK", "TOPIC"] } },
      orderBy: { startedAt: "desc" },
      take: 8,
      select: { id: true, title: true, status: true, startedAt: true, activeMs: true, summary: true },
    }),
    prisma.vocabularyProgress.findMany({
      where: { userId: user.id, introducedAt: { not: null }, vocabulary: ready },
      orderBy: { introducedAt: "desc" },
      take: 6,
      select: { vocabulary: { select: { id: true, headword: true } } },
    }),
    getSettings(user.id),
  ]);
  const [learned, weak, favorites, readyCount] = counts;
  const selectedIds = sp.ids?.split(",").filter(Boolean) ?? [];
  const selected = selectedIds.length
    ? await prisma.vocabulary.findMany({ where: { AND: [{ id: { in: selectedIds } }, ready] }, select: { id: true, headword: true } })
    : [];
  return (
    <PageContainer>
      <PageHeader
        title="Practice Center"
        description="Targeted active recall. Practice results feed weak-word detection and statistics but never change your FSRS schedule."
      />
      <PracticeCenter
        counts={{ learned, weak, favorites, ready: readyCount }}
        selected={selected}
        initialMode={sp.mode === "weak" ? "weak" : null}
        recentLearned={recentLearned.map((r) => r.vocabulary)}
        typoTolerance={settings.typoTolerance}
      />
      <Section className="mt-4" title="Practice history" description="Your recent practice sessions">
        {history.length === 0 ? (
          <p className="text-muted-foreground text-[13.5px]">No practice sessions yet.</p>
        ) : (
          <ul className="divide-y text-[13.5px]">
            {history.map((h) => {
              const s = h.summary as { accuracy?: number | null; exercises?: number } | null;
              return (
                <li key={h.id} className="flex items-center justify-between gap-3 py-2.5">
                  <Link href={`/session/${h.id}`} className="font-medium hover:underline">
                    {h.title}
                  </Link>
                  <span className="text-muted-foreground tabular">
                    {new Date(h.startedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ·{" "}
                    {h.status === "COMPLETED"
                      ? `${s?.exercises ?? 0} exercises · ${s?.accuracy != null ? `${Math.round(s.accuracy * 100)}%` : "—"}`
                      : h.status.toLowerCase()}{" "}
                    · {formatDuration(h.activeMs)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Section>
    </PageContainer>
  );
}
