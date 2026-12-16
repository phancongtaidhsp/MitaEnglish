import { PageContainer, PageHeader } from "@/components/common/page";
import { PlacementCheck } from "@/components/roadmap/placement";
import { requirePageUser } from "@/server/auth/current-user";

export const dynamic = "force-dynamic";
export const metadata = { title: "Placement check" };

export default async function PlacementPage() {
  await requirePageUser();
  return (
    <PageContainer size="narrow">
      <PageHeader
        title="Placement check"
        description="An optional 5-minute check. Say whether you know each word; we verify with a quick meaning question. Verified words are scheduled as known so you can skip them."
      />
      <PlacementCheck />
    </PageContainer>
  );
}
