import { PageContainer, PageHeader } from "@/components/common/page";
import { StatsView } from "@/components/stats/stats-view";
import { getSettings } from "@/server/settings/service";
import { getStatistics, resolveRange } from "@/server/stats/service";
import { dayKey } from "@/lib/time";

export const dynamic = "force-dynamic";
export const metadata = { title: "Statistics" };

export default async function StatsPage({ searchParams }: { searchParams: Promise<{ range?: string; from?: string; to?: string }> }) {
  const sp = await searchParams;
  const settings = await getSettings();
  const range = resolveRange(sp.range, sp.from, sp.to, dayKey(new Date(), settings.timezone));
  const stats = await getStatistics(range);
  return (
    <PageContainer size="wide">
      <PageHeader
        title="Statistics"
        description="Observed results from your reviews and practice, kept separate from model-estimated retention."
      />
      <StatsView stats={JSON.parse(JSON.stringify(stats))} preset={range.preset} />
    </PageContainer>
  );
}
