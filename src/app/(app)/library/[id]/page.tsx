import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageContainer } from "@/components/common/page";
import { DetailActions, EntryStatusPanel, LearningPanel } from "@/components/library/detail-panels";
import { VocabularyLearningView } from "@/components/vocab/vocabulary-view";
import { requirePageUser } from "@/server/auth/current-user";
import { getVocabularyLearning, getVocabularyView } from "@/server/vocabulary/queries";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requirePageUser();
  const view = await getVocabularyView(user, id).catch(() => null);
  return { title: view?.doc.headword ?? "Vocabulary" };
}

export default async function VocabularyDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requirePageUser();
  const [view, learning] = await Promise.all([
    getVocabularyView(user, id).catch(() => null),
    getVocabularyLearning(user, id).catch(() => null),
  ]);
  if (!view || !learning) notFound();
  const data = JSON.parse(JSON.stringify({ view, learning })) as { view: typeof view; learning: typeof learning };
  return (
    <PageContainer size="wide">
      <Link href="/library" className="text-muted-foreground hover:text-foreground mb-4 inline-flex items-center gap-1 text-[13px]">
        <ChevronLeft className="size-4" /> Library
      </Link>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="bg-card min-w-0 rounded-3xl border p-5 sm:p-8">
          <VocabularyLearningView view={data.view} mode="detail" actions={<DetailActions view={data.view} />} />
        </div>
        <div className="space-y-4">
          <EntryStatusPanel view={data.view} />
          <LearningPanel view={data.view} learning={data.learning} />
        </div>
      </div>
    </PageContainer>
  );
}
