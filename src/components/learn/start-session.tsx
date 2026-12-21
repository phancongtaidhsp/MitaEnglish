"use client";

import { ArrowRight, Loader2, Plus, RotateCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api, errorMessage } from "@/lib/client/api";

type StartBody =
  | { type: "DAILY"; extra?: boolean }
  | { type: "TOPIC"; categoryKey?: string | null; topic?: string | null; count?: number }
  | { type: "PRACTICE"; types: string[]; source: string; count?: number; vocabularyIds?: string[]; categoryKey?: string | null }
  | { type: "WEAK"; vocabularyIds?: string[]; count?: number };

export function useStartSession() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const start = async (body: StartBody) => {
    setBusy(true);
    try {
      const r = await api<{ id: string }>("/api/sessions", { method: "POST", body });
      router.push(`/session/${r.id}`);
    } catch (e) {
      toast.error(errorMessage(e));
      setBusy(false);
    }
  };
  return { start, busy };
}

export function DailyStart({ resumeId, hasWork }: { resumeId: string | null; hasWork: boolean }) {
  const { start, busy } = useStartSession();
  const router = useRouter();
  return (
    <div className="flex flex-wrap gap-2">
      {resumeId ? (
        <Button size="lg" className="h-11" onClick={() => router.push(`/session/${resumeId}`)}>
          Resume session <ArrowRight />
        </Button>
      ) : (
        <Button size="lg" className="h-11" disabled={busy || !hasWork} onClick={() => start({ type: "DAILY" })}>
          {busy ? <Loader2 className="animate-spin" /> : null} Start today&apos;s session <ArrowRight />
        </Button>
      )}
      <Button size="lg" variant="outline" className="h-11" disabled={busy} onClick={() => start({ type: "DAILY", extra: true })}>
        <Plus /> Learn extra words
      </Button>
    </div>
  );
}

/** "Review these words": a practice session over the given words (a day's words, for example). */
export function ReviewWordsButton({ ids, label }: { ids: string[]; label?: string }) {
  const { start, busy } = useStartSession();
  return (
    <Button
      disabled={busy || ids.length === 0}
      onClick={() =>
        start({
          type: "PRACTICE",
          source: "selected",
          types: [],
          vocabularyIds: ids.slice(0, 200),
          count: Math.min(40, Math.max(10, ids.length * 2)),
        })
      }
    >
      {busy ? <Loader2 className="animate-spin" /> : <RotateCcw />} {label ?? "Review these words"}
    </Button>
  );
}

export function TopicStartButton({ categoryKey, topic, label }: { categoryKey?: string | null; topic?: string | null; label?: string }) {
  const { start, busy } = useStartSession();
  return (
    <Button size="sm" variant="outline" disabled={busy} onClick={() => start({ type: "TOPIC", categoryKey, topic, count: 5 })}>
      {busy ? <Loader2 className="animate-spin" /> : null} {label ?? "Learn 5 words"}
    </Button>
  );
}
