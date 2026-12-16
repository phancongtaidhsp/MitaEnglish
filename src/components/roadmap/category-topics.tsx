"use client";

import { ChevronDown, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { TopicStartButton } from "@/components/learn/start-session";

export interface TopicRow {
  name: string;
  total: number;
  learned: number;
  ready: number;
  assigned: boolean;
  subtopics: { name: string; total: number; learned: number; ready: number }[];
}

const COLLAPSED_COUNT = 6;
/** Server-side bucket name for entries without a subtopic (see NO_SUBTOPIC in the roadmap service). */
const NO_SUBTOPIC = "Other";

function MiniBar({ learned, total }: { learned: number; total: number }) {
  return (
    <span className="bg-muted hidden h-1.5 w-12 overflow-hidden rounded-full sm:block" aria-hidden>
      <span className="bg-primary block h-full rounded-full" style={{ width: `${total ? (learned / total) * 100 : 0}%` }} />
    </span>
  );
}

/** Topics of one roadmap category, each expandable into its subtopics; "Show all" beyond the first few. */
export function CategoryTopics({ topics, enabled }: { topics: TopicRow[]; enabled: boolean }) {
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const uid = useId();
  if (topics.length === 0) {
    return <p className="text-muted-foreground mt-3 py-2 text-[13px]">No entries yet — import or create words in this area.</p>;
  }
  const visible = showAll ? topics : topics.slice(0, COLLAPSED_COUNT);
  const toggle = (name: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  return (
    <div className="mt-3">
      <ul className="divide-y">
        {visible.map((t, index) => {
          const expanded = open.has(t.name);
          const hasSubs = t.subtopics.length > 1 || (t.subtopics.length === 1 && t.subtopics[0]!.name !== NO_SUBTOPIC);
          const panelId = `${uid}-subtopics-${index}`;
          return (
            <li key={t.name} className="py-1.5">
              <div className="flex items-center justify-between gap-2 text-[13.5px]">
                <div className="flex min-w-0 items-center gap-1">
                  {hasSubs ? (
                    <button
                      type="button"
                      className="hover:bg-muted text-muted-foreground -ml-1 rounded p-0.5"
                      aria-expanded={expanded}
                      aria-controls={panelId}
                      aria-label={`${expanded ? "Hide" : "Show"} subtopics of ${t.name}`}
                      onClick={() => toggle(t.name)}
                    >
                      {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                    </button>
                  ) : (
                    <span className="w-5 shrink-0" aria-hidden />
                  )}
                  {t.assigned ? (
                    <Link href={`/library?topic=${encodeURIComponent(t.name)}`} className="min-w-0 truncate hover:underline">
                      {t.name}
                    </Link>
                  ) : (
                    <span className="text-muted-foreground min-w-0 truncate">{t.name} (no topic)</span>
                  )}
                </div>
                <span className="text-muted-foreground tabular flex shrink-0 items-center gap-2">
                  <MiniBar learned={t.learned} total={t.total} />
                  {t.learned}/{t.total}
                  {t.ready > 0 && enabled && t.assigned && <TopicStartButton topic={t.name} label="Learn" />}
                </span>
              </div>
              {hasSubs && expanded && (
                <ul id={panelId} className="mt-1 mb-1 ml-6 space-y-1 border-l pl-3">
                  {t.subtopics.map((s) => (
                    <li key={s.name} className="flex items-center justify-between gap-2 text-[12.5px]">
                      <span className={cn("min-w-0 truncate", s.name === NO_SUBTOPIC && "text-muted-foreground")}>{s.name}</span>
                      <span className="text-muted-foreground tabular flex shrink-0 items-center gap-2">
                        {s.ready > 0 && <span className="text-[11.5px]">{s.ready} ready</span>}
                        {s.learned}/{s.total}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {topics.length > COLLAPSED_COUNT && (
        <Button variant="ghost" size="sm" className="mt-1" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
          {showAll ? "Show fewer topics" : `Show all ${topics.length} topics`}
          <ChevronDown className={cn("transition-transform", showAll && "rotate-180")} />
        </Button>
      )}
    </div>
  );
}
