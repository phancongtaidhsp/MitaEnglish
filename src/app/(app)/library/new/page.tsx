import { PageContainer, PageHeader } from "@/components/common/page";
import { VocabularyEditor } from "@/components/library/vocabulary-editor";
import { parseVocabularyDocument } from "@/lib/vocabulary/schema";

export const metadata = { title: "New vocabulary" };

export default async function NewVocabularyPage({ searchParams }: { searchParams: Promise<{ headword?: string }> }) {
  const { headword } = await searchParams;
  const initial = parseVocabularyDocument({
    headword: headword?.trim() || "new",
    senses: [{ partOfSpeech: "NOUN" }],
  });
  return (
    <PageContainer size="wide">
      <PageHeader
        title="New vocabulary"
        description="Fill in every mandatory section, or let AI draft the entry and review it before saving."
      />
      <VocabularyEditor mode="create" initial={{ ...initial, headword: headword?.trim() ?? "", lemma: "" }} />
    </PageContainer>
  );
}
