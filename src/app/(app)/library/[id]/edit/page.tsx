import { notFound, redirect } from "next/navigation";
import { PageContainer, PageHeader } from "@/components/common/page";
import { VocabularyEditor } from "@/components/library/vocabulary-editor";
import { requirePageUser } from "@/server/auth/current-user";
import { getVocabularyView, topicNames } from "@/server/vocabulary/queries";

export const dynamic = "force-dynamic";
export const metadata = { title: "Edit vocabulary" };

export default async function EditVocabularyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requirePageUser();
  const view = await getVocabularyView(user, id).catch(() => null);
  if (!view) notFound();
  // Shared library entries are edited by administrators only; learners see the entry instead.
  if (!view.canEdit) redirect(`/library/${id}`);
  const topics = await topicNames();
  return (
    <PageContainer size="wide">
      <PageHeader
        eyebrow="Edit"
        title={view.doc.headword}
        description="Sections you change are marked as manually edited and are protected from AI regeneration."
      />
      <VocabularyEditor mode="edit" id={id} initial={view.doc} topics={topics} />
    </PageContainer>
  );
}
