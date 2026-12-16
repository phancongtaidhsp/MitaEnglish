import { PageContainer, PageHeader } from "@/components/common/page";
import { ImportWizard } from "@/components/import/import-wizard";
import { getAiConfig } from "@/server/ai/config";
import { requirePageUser } from "@/server/auth/current-user";
import { listImportJobs } from "@/server/import/service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Smart import" };

export default async function ImportPage({ searchParams }: { searchParams: Promise<{ job?: string }> }) {
  const user = await requirePageUser();
  const [{ job }, jobs, ai] = await Promise.all([searchParams, listImportJobs(user.id), getAiConfig(user)]);
  return (
    <PageContainer size="wide">
      <PageHeader
        title="Smart import"
        description="Add words from a list, an article, documentation, messages, CSV or JSON. Preview everything before it reaches your library."
      />
      <ImportWizard
        initialJobId={job ?? null}
        recentJobs={JSON.parse(JSON.stringify(jobs))}
        ai={{ enabled: ai.enabled, reason: ai.reason, provider: ai.provider, baseUrl: ai.baseUrl, model: ai.model }}
      />
    </PageContainer>
  );
}
