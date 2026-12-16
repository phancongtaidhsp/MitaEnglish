import { PageContainer, PageHeader } from "@/components/common/page";
import { VocabularyEditor } from "@/components/library/vocabulary-editor";
import { requirePageUser } from "@/server/auth/current-user";
import { topicNames } from "@/server/vocabulary/queries";
import { parseVocabularyDocument } from "@/lib/vocabulary/schema";

export const dynamic = "force-dynamic";
export const metadata = { title: "New vocabulary" };

export default async function NewVocabularyPage({ searchParams }: { searchParams: Promise<{ headword?: string }> }) {
  const user = await requirePageUser();
  const { headword } = await searchParams;
  const topics = await topicNames();
  const initial = parseVocabularyDocument({
    headword: headword?.trim() || "new",
    senses: [{ partOfSpeech: "NOUN" }],
  });
  return (
    <PageContainer size="wide">
      <PageHeader
        title="New vocabulary"
        description={
          user.role === "ADMIN"
            ? "New entries go to the shared library. Fill in every mandatory section, or let AI draft the entry and review it before saving."
            : "New entries are private to you. Fill in every mandatory section, or let AI draft the entry and review it before saving."
        }
      />
      <VocabularyEditor mode="create" initial={{ ...initial, headword: headword?.trim() ?? "", lemma: "" }} topics={topics} />
    </PageContainer>
  );
}
