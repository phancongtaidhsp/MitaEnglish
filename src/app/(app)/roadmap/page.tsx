import { Compass, Sparkles } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { PageContainer, PageHeader, Section } from "@/components/common/page";
import { TopicStartButton } from "@/components/learn/start-session";
import { CategoryTopics } from "@/components/roadmap/category-topics";
import { LearningPaths } from "@/components/roadmap/learning-paths";
import { RoadmapCategoryControls } from "@/components/roadmap/roadmap-controls";
import { requirePageUser } from "@/server/auth/current-user";
import { getRoadmap } from "@/server/roadmap/service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Learning Roadmap" };

export default async function RoadmapPage() {
  const user = await requirePageUser();
  const r = await getRoadmap(user.id);
  const overall = r.totalTarget ? r.totalLearned / r.totalTarget : 0;
  return (
    <PageContainer>
      <PageHeader
        title="Learning Roadmap"
        description="Six areas, 2,400 target entries. Start with B1–B2 and introduce C1 gradually; skip what you already know."
        actions={
          <Button asChild variant="outline">
            <Link href="/roadmap/placement">
              <Compass /> Placement check
            </Link>
          </Button>
        }
      />
      <section className="bg-card rounded-2xl border p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-muted-foreground text-[13px]">Overall progress</div>
            <div className="tabular text-3xl font-semibold">
              {r.totalLearned} <span className="text-muted-foreground text-lg font-normal">/ {r.totalTarget.toLocaleString()} entries</span>
            </div>
          </div>
          {r.recommended && (
            <div className="bg-accent/60 flex max-w-full min-w-0 items-center gap-3 rounded-xl px-3.5 py-2.5">
              <Sparkles className="text-primary size-4 shrink-0" />
              <div className="min-w-0 text-[13.5px]">
                Recommended next: <b>{r.recommended.topic ?? r.recommended.categoryName}</b>{" "}
                <span className="text-muted-foreground">
                  {r.recommended.source === "path"
                    ? `(path: ${r.recommended.pathName})`
                    : r.recommended.categoryName
                      ? `(${r.recommended.categoryName})`
                      : ""}
                </span>
              </div>
              <TopicStartButton
                topic={r.recommended.topic}
                categoryKey={r.recommended.topic ? null : r.recommended.categoryKey}
                label={r.recommended.source === "path" ? "Continue path" : "Start"}
              />
            </div>
          )}
        </div>
        <div className="bg-muted mt-4 h-2.5 overflow-hidden rounded-full">
          <div className="bg-primary h-full rounded-full" style={{ width: `${Math.max(0.5, overall * 100)}%` }} />
        </div>
      </section>

      <LearningPaths paths={r.paths} topics={r.topicOptions} categories={r.categories.map((c) => ({ key: c.key, name: c.name }))} />

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {r.categories.map((c) => {
          const pct = Math.min(1, c.learned / Math.max(1, c.target));
          return (
            <Section
              key={c.key}
              className={c.enabled ? "" : "opacity-60"}
              title={c.name}
              description={c.description}
              actions={
                <RoadmapCategoryControls
                  categoryKey={c.key}
                  categoryName={c.name}
                  priority={c.priority}
                  enabled={c.enabled}
                  target={c.target}
                />
              }
            >
              <div className="flex items-baseline justify-between text-[13px]">
                <span>
                  <b className="tabular">{c.learned}</b> learned · <span className="tabular">{c.active}</span> active ·{" "}
                  <span className="tabular">{c.availableNew}</span> ready to learn
                </span>
                <span className="text-muted-foreground tabular">target {c.target}</span>
              </div>
              <div className="bg-muted mt-2 h-2 overflow-hidden rounded-full">
                <div className="bg-primary h-full rounded-full" style={{ width: `${Math.max(0.5, pct * 100)}%` }} />
              </div>
              <div className="text-muted-foreground mt-3 flex flex-wrap gap-1.5 text-[11.5px]">
                {Object.entries(c.byCefr)
                  .filter(([, n]) => n > 0)
                  .map(([l, n]) => (
                    <span key={l} className="bg-muted tabular rounded-md px-1.5 py-0.5">
                      {l}: {n}
                    </span>
                  ))}
              </div>
              <CategoryTopics topics={c.topics} enabled={c.enabled} />
            </Section>
          );
        })}
      </div>
    </PageContainer>
  );
}
