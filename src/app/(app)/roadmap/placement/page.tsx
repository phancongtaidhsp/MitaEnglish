import { PageContainer, PageHeader } from "@/components/common/page";
import { PlacementCheck } from "@/components/roadmap/placement";

export const metadata = { title: "Placement check" };

export default function PlacementPage() {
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
