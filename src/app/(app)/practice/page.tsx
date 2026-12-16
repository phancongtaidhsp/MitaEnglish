import { PageContainer, PageHeader, Section } from "@/components/common/page";
import { PracticeCenter } from "@/components/practice/practice-center";
import { prisma } from "@/server/db";
import { getSettings } from "@/server/settings/service";
import { formatDuration } from "@/lib/time";
import Link from "next/link";

export const dynamic = "force-dynamic";
export const metadata = { title: "Practice" };

export default async function PracticePage({ searchParams }: { searchParams: Promise<{ ids?: string; mode?: string }> }) {
  const sp = await searchParams;
  const [counts, history, recentLearned, settings] = await Promise.all([
    Promise.all([
      prisma.vocabulary.count({ where: { introducedAt: { not: null }, contentStatus: "READY" } }),
      prisma.vocabularyProgress.count({ where: { isWeak: true } }),
      prisma.vocabulary.count({ where: { isFavorite: true, contentStatus: "READY" } }),
      prisma.vocabulary.count({ where: { contentStatus: "READY" } }),
    ]),
    prisma.learningSession.findMany({
      where: { type: { in: ["PRACTICE", "WEAK", "TOPIC"] } },
      orderBy: { startedAt: "desc" },
      take: 8,
      select: { id: true, title: true, status: true, startedAt: true, activeMs: true, summary: true },
    }),
    prisma.vocabulary.findMany({
      where: { introducedAt: { not: null }, contentStatus: "READY" },
      orderBy: { introducedAt: "desc" },
      take: 6,
      select: { id: true, headword: true },
    }),
    getSettings(),
  ]);
  const [learned, weak, favorites, ready] = counts;
  const selectedIds = sp.ids?.split(",").filter(Boolean) ?? [];
  const selected = selectedIds.length
    ? await prisma.vocabulary.findMany({ where: { id: { in: selectedIds } }, select: { id: true, headword: true } })
    : [];
  return (
    <PageContainer>
      <PageHeader
        title="Practice Center"
        description="Targeted active recall. Practice results feed weak-word detection and statistics but never change your FSRS schedule."
      />
      <PracticeCenter
        counts={{ learned, weak, favorites, ready }}
        selected={selected}
        initialMode={sp.mode === "weak" ? "weak" : null}
        recentLearned={recentLearned}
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
