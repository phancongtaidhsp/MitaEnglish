"use client";

import { ArrowRight, Loader2, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { api, errorMessage } from "@/lib/client/api";

type StartBody =
  | { type: "DAILY"; availableMinutes?: number; extra?: boolean }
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

const MINUTES = [15, 30, 45, 60];

export function DailyStart({ defaultMinutes, resumeId, hasWork }: { defaultMinutes: number; resumeId: string | null; hasWork: boolean }) {
  const { start, busy } = useStartSession();
  const router = useRouter();
  const [minutes, setMinutes] = useState(MINUTES.includes(defaultMinutes) ? defaultMinutes : 30);
  const [plan, setPlan] = useState<{ newCount: number; reviewCount: number; estimatedMinutes: number; notes: string[] } | null>(null);

  const choose = async (m: number) => {
    setMinutes(m);
    try {
      setPlan(await api(`/api/plan?minutes=${m}`));
    } catch {
      setPlan(null);
    }
  };

  return (
    <div className="space-y-4">
      {!resumeId && (
        <div>
          <div className="text-muted-foreground mb-2 text-[13px] font-medium">How much time do you have today?</div>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Available learning time">
            {MINUTES.map((m) => (
              <button
                key={m}
                role="radio"
                aria-checked={minutes === m}
                onClick={() => choose(m)}
                className={cn(
                  "rounded-full border px-3.5 py-1.5 text-[14px] transition-colors",
                  minutes === m ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted",
                )}
              >
                {m} min
              </button>
            ))}
          </div>
          {plan && (
            <p className="text-muted-foreground mt-2 text-[13px]">
              Plan for {minutes} min: {plan.reviewCount} reviews, {plan.newCount} new words (~{plan.estimatedMinutes} min).{" "}
              {plan.notes.join(" ")}
            </p>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {resumeId ? (
          <Button size="lg" className="h-11" onClick={() => router.push(`/session/${resumeId}`)}>
            Resume session <ArrowRight />
          </Button>
        ) : (
          <Button
            size="lg"
            className="h-11"
            disabled={busy || !hasWork}
            onClick={() => start({ type: "DAILY", availableMinutes: minutes })}
          >
            {busy ? <Loader2 className="animate-spin" /> : null} Start today&apos;s session <ArrowRight />
          </Button>
        )}
        <Button size="lg" variant="outline" className="h-11" disabled={busy} onClick={() => start({ type: "DAILY", extra: true })}>
          <Plus /> Learn extra words
        </Button>
      </div>
    </div>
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
