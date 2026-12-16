import { notFound } from "next/navigation";
import { PageContainer, PageHeader } from "@/components/common/page";
import { VocabularyEditor } from "@/components/library/vocabulary-editor";
import { getVocabularyDocument } from "@/server/vocabulary/repository";

export const dynamic = "force-dynamic";
export const metadata = { title: "Edit vocabulary" };

export default async function EditVocabularyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const doc = await getVocabularyDocument(id).catch(() => null);
  if (!doc) notFound();
  return (
    <PageContainer size="wide">
      <PageHeader
        eyebrow="Edit"
        title={doc.headword}
        description="Sections you change are marked as manually edited and are protected from AI regeneration."
      />
      <VocabularyEditor mode="edit" id={id} initial={doc} />
    </PageContainer>
  );
}
