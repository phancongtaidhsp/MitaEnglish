"use client";

import { useRouter } from "next/navigation";
import { CheckCircle2, Hourglass, Loader2, RefreshCw, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useShortcuts } from "@/hooks/use-shortcuts";
import { api, errorMessage, requestId } from "@/lib/client/api";
import { Flashcard, type FlashcardData } from "./flashcard";

interface ReviewResponse {
  card: (FlashcardData & { kind: string }) | null;
  remaining: number;
  waitingLearning: number;
  nextWaitingDue: string | null;
  summary: { overdue: number; dueToday: number; learning: number; total: number; buriedSiblings: number };
}

/** Standalone review queue (outside the daily session), with recovery: the queue lives on the server. */
export function ReviewRunner() {
  const router = useRouter();
  const [data, setData] = useState<ReviewResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [canUndo, setCanUndo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      setData(await api<ReviewResponse>("/api/review"));
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch the queue on mount
    void load();
  }, [load]);

  // Learning-step cards come back after a few minutes; poll gently while waiting.
  useEffect(() => {
    if (!data || data.card || !data.waitingLearning || !data.nextWaitingDue) return;
    const wait = Math.max(5_000, new Date(data.nextWaitingDue).getTime() - Date.now() + 500);
    const t = setTimeout(() => void load(), Math.min(wait, 60_000));
    return () => clearTimeout(t);
  }, [data, load]);

  useShortcuts({ escape: () => router.push("/review") });

  const rate = async (rating: 1 | 2 | 3 | 4, meta: { durationMs: number; variant: string }) => {
    if (!data?.card) return;
    setBusy(true);
    try {
      const r = await api<{ isLeech: boolean }>("/api/review", {
        method: "POST",
        body: {
          cardId: data.card.cardId,
          rating,
          clientRequestId: requestId(),
          durationMs: meta.durationMs,
          expectedVersion: data.card.version,
          variant: meta.variant,
        },
      });
      if (r.isLeech)
        toast.warning("Leech detected", {
          description: "This card keeps lapsing. It's flagged as weak — consider adding a personal note or mnemonic.",
        });
      setDone((d) => d + 1);
      if (rating >= 2) setCorrect((c) => c + 1);
      setCanUndo(true);
      await load();
    } catch (e) {
      toast.error(errorMessage(e));
      await load();
    } finally {
      setBusy(false);
    }
  };

  const undo = async () => {
    setBusy(true);
    try {
      await api("/api/review/undo", { method: "POST", body: {} });
      setDone((d) => Math.max(0, d - 1));
      setCanUndo(false);
      toast.success("Last review undone");
      await load();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const total = done + (data?.remaining ?? 0);
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="bg-background/90 sticky top-0 z-20 border-b backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <Button asChild variant="ghost" size="icon-sm" aria-label="Leave review">
            <Link href="/review">
              <X />
            </Link>
          </Button>
          <div className="min-w-0 flex-1">
            <div className="mb-1.5 flex justify-between text-[12.5px]">
              <span className="font-medium">Review</span>
              <span className="tabular text-muted-foreground">
                {done} done · {data?.remaining ?? 0} remaining
              </span>
            </div>
            <div className="bg-muted h-1.5 overflow-hidden rounded-full">
              <div className="bg-primary h-full rounded-full transition-all" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
            </div>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 pt-6 sm:pt-10">
        {error ? (
          <div className="mx-auto max-w-md text-center">
            <p className="text-destructive">{error}</p>
            <Button className="mt-4" onClick={load}>
              <RefreshCw /> Retry
            </Button>
          </div>
        ) : !data ? (
          <div className="mt-20 flex justify-center">
            <Loader2 className="text-muted-foreground size-6 animate-spin" />
          </div>
        ) : data.card ? (
          <Flashcard
            key={data.card.cardId + data.card.version}
            card={data.card}
            busy={busy}
            onRate={rate}
            canUndo={canUndo}
            onUndo={undo}
          />
        ) : (
          <div className="bg-card mx-auto mt-10 max-w-md rounded-3xl border p-8 text-center">
            {data.waitingLearning > 0 ? (
              <>
                <Hourglass className="text-primary mx-auto size-9" />
                <h2 className="mt-3 text-lg font-semibold">Short break</h2>
                <p className="text-muted-foreground mt-1 text-sm">
                  {data.waitingLearning} card{data.waitingLearning === 1 ? "" : "s"} will be ready again at{" "}
                  {new Date(data.nextWaitingDue!).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}. This page refreshes
                  automatically.
                </p>
              </>
            ) : (
              <>
                <CheckCircle2 className="text-primary mx-auto size-9" />
                <h2 className="mt-3 text-lg font-semibold">All reviews done</h2>
                <p className="text-muted-foreground mt-1 text-sm">
                  {done > 0
                    ? `You reviewed ${done} card${done === 1 ? "" : "s"} (${Math.round((correct / done) * 100)}% recalled).`
                    : "Nothing is due right now."}
                </p>
              </>
            )}
            <div className="mt-5 flex justify-center gap-2">
              {canUndo && (
                <Button variant="ghost" onClick={undo} disabled={busy}>
                  Undo last
                </Button>
              )}
              <Button asChild>
                <Link href="/">Dashboard</Link>
              </Button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
