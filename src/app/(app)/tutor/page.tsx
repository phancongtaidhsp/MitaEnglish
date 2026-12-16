import { PageContainer, PageHeader } from "@/components/common/page";
import { TutorView } from "@/components/tutor/tutor-view";
import { TUTOR_TASKS } from "@/server/ai/prompts";
import { listConversations } from "@/server/ai/tutor";
import { requirePageUser } from "@/server/auth/current-user";
import { prisma } from "@/server/db";
import { readableVocabularyWhere } from "@/server/vocabulary/access";

export const dynamic = "force-dynamic";
export const metadata = { title: "AI Tutor" };

export default async function TutorPage({
  searchParams,
}: {
  searchParams: Promise<{ task?: string; q?: string; v?: string; c?: string }>;
}) {
  const user = await requirePageUser();
  const sp = await searchParams;
  const [conversations, contextVocab] = await Promise.all([
    listConversations(user.id),
    sp.v
      ? prisma.vocabulary.findMany({
          where: { AND: [{ id: { in: sp.v.split(",") } }, readableVocabularyWhere(user)] },
          select: { id: true, headword: true },
        })
      : Promise.resolve([]),
  ]);
  const tasks = Object.entries(TUTOR_TASKS).map(([key, t]) => ({ key, label: t.label }));
  return (
    <PageContainer size="wide" className="pb-4">
      <PageHeader
        title="AI Tutor"
        description="Explanations in Vietnamese, corrections, comparisons and practice — personalised to your profile and learning history."
      />
      <TutorView
        conversations={JSON.parse(JSON.stringify(conversations))}
        tasks={tasks}
        initial={{
          task: sp.task && sp.task in TUTOR_TASKS ? sp.task : "free",
          message: sp.q ?? "",
          vocabulary: contextVocab,
          conversationId: sp.c ?? null,
        }}
      />
    </PageContainer>
  );
}
