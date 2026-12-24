import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageContainer, PageHeader } from "@/components/common/page";
import { GrammarLessonView } from "@/components/grammar/lesson-view";
import { requirePageUser } from "@/server/auth/current-user";
import { AppError } from "@/server/errors";
import { getGrammarLesson } from "@/server/grammar/service";
import { grammarLessons } from "@/server/grammar/lessons";
import { GRAMMAR_KEYS } from "@/lib/grammar/schema";

export const dynamic = "force-dynamic";
export const metadata = { title: "Grammar lesson" };

export default async function GrammarLessonPage({ params }: { params: Promise<{ key: string }> }) {
  const user = await requirePageUser();
  const { key } = await params;
  const data = await getGrammarLesson(user.id, key).catch((e: unknown) => {
    if (e instanceof AppError && e.status === 404) return null;
    throw e;
  });
  if (!data) notFound();
  const nextKey = GRAMMAR_KEYS[GRAMMAR_KEYS.indexOf(key) + 1];
  const following = nextKey ? { key: nextKey, titleVi: grammarLessons().get(nextKey)!.titleVi } : null;
  return (
    <PageContainer size="narrow">
      <PageHeader
        eyebrow={
          <Link href="/grammar" className="hover:text-foreground inline-flex items-center gap-1">
            <ChevronLeft className="size-3.5" /> Grammar
          </Link>
        }
        title={data.lesson.titleVi}
        description={`${data.lesson.title} · ${data.lesson.cefr}${data.progress ? ` · best score ${data.progress.bestPercent}%` : ""}`}
      />
      <GrammarLessonView key={key} lesson={data.lesson} following={following} />
    </PageContainer>
  );
}
