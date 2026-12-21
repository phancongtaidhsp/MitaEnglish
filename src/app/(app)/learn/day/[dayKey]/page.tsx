import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageContainer, PageHeader, Section } from "@/components/common/page";
import { ReviewWordsButton } from "@/components/learn/start-session";
import { Badge } from "@/components/ui/badge";
import { requirePageUser } from "@/server/auth/current-user";
import { AppError } from "@/server/errors";
import { getLearningDayWords } from "@/server/progress/journey";
import { formatDayKey } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata = { title: "Words learned" };

export default async function LearningDayPage({ params }: { params: Promise<{ dayKey: string }> }) {
  const user = await requirePageUser();
  const { dayKey } = await params;
  const words = await getLearningDayWords(user, dayKey).catch((e: unknown) => {
    if (e instanceof AppError && e.status === 400) return null;
    throw e;
  });
  if (!words) notFound();

  return (
    <PageContainer size="narrow">
      <PageHeader
        eyebrow={
          <Link href="/learn" className="hover:text-foreground inline-flex items-center gap-1">
            <ChevronLeft className="size-3.5" /> Today&apos;s Learning
          </Link>
        }
        title={formatDayKey(dayKey, { long: true, year: true })}
        description={
          words.length ? `${words.length} word${words.length === 1 ? "" : "s"} learned on this day.` : "No words were learned on this day."
        }
        actions={words.length > 0 ? <ReviewWordsButton ids={words.map((w) => w.id)} /> : undefined}
      />
      {words.length > 0 && (
        <Section>
          <ul className="divide-y">
            {words.map((w, i) => (
              <li key={w.id}>
                <Link href={`/library/${w.id}`} className="hover:bg-muted/60 -mx-2 flex items-start gap-3 rounded-lg px-2 py-2.5">
                  <span className="text-muted-foreground tabular w-6 shrink-0 pt-0.5 text-right text-[12.5px]">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[15px] font-semibold">{w.headword}</span>
                      {w.partOfSpeech && <span className="text-muted-foreground text-[12.5px]">{w.partOfSpeech.toLowerCase().replace(/_/g, " ")}</span>}
                      {w.cefr && <Badge variant="outline">{w.cefr}</Badge>}
                      {w.known && <Badge variant="secondary">already known</Badge>}
                    </div>
                    {w.meaningVi && <div className="text-muted-foreground mt-0.5 text-[13.5px]">{w.meaningVi}</div>}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </PageContainer>
  );
}
