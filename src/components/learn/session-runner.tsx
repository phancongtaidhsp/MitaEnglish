"use client";

import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Dumbbell,
  Heart,
  Hourglass,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "@/components/learn/kbd";
import { VocabularyLearningView } from "@/components/vocab/vocabulary-view";
import { ShortcutsActive, useShortcuts } from "@/hooks/use-shortcuts";
import { api, errorMessage, requestId } from "@/lib/client/api";
import type { ExerciseFeedback, ExercisePublic } from "@/lib/practice/types";
import type { VocabularyView } from "@/server/vocabulary/queries";
import { ExerciseCard, type AiEvaluation } from "./exercise";
import { Flashcard, type FlashcardData } from "./flashcard";
import { PassedScreenView, type PassedScreenData } from "./passed-screen";
import { SessionSummaryView, type SessionSummary } from "./session-summary";

interface StepInfo {
  step: string;
  title: string;
  description: string;
  total: number;
  done: number;
}

interface CurrentItem {
  id: string;
  step: string;
  kind: string;
  optional: boolean;
  status: string;
  introduce?: { vocabulary: VocabularyView; group: number; revisit: boolean };
  flashcard?: FlashcardData;
  reviewBlock?: {
    done: boolean;
    remaining?: number;
    reviewed?: number;
    total: number;
    waiting?: number;
    nextWaitingDue?: string | null;
    card?: FlashcardData;
  };
  exercise?: ExercisePublic;
  missingCard?: boolean;
}

export interface SessionState {
  session: {
    id: string;
    type: string;
    title: string;
    status: string;
    startedAt: string;
    totalItems: number;
    doneItems: number;
  };
  steps: StepInfo[];
  current: CurrentItem | null;
  /** Words already introduced in this session (for previous/next navigation). */
  introduced: string[];
  /** Words with an extra exercise queued via "Practise more". */
  extraPractice: string[];
  /** Screens already passed, oldest first: "Back" shows them again, read-only. */
  passed: { itemId: string; reviewLogId?: string }[];
  /** "Restart": go through the whole session again from the beginning. */
  canRestart?: boolean;
  finished: boolean;
  summary: SessionSummary | null;
}

/** Session lifecycle calls (pause, resume, finish). Study time is not recorded. */
function useSessionControl(sessionId: string) {
  return useCallback(
    async (action: "pause" | "finish" | "resume") => {
      try {
        await api(`/api/sessions/${sessionId}`, { method: "PATCH", body: { action } });
      } catch {
        /* failures are non-fatal: the next action or page load catches up */
      }
    },
    [sessionId],
  );
}

function StepProgress({ steps, current }: { steps: StepInfo[]; current: string | null }) {
  return (
    <div className="flex w-full gap-1" aria-label="Session progress">
      {steps.map((s) => (
        <div key={s.step} className="min-w-0 flex-1" title={`${s.title}: ${s.done}/${s.total}`}>
          <div className="bg-muted h-1.5 overflow-hidden rounded-full">
            <div
              className={cn("h-full rounded-full transition-all duration-500", s.done === s.total ? "bg-primary/60" : "bg-primary")}
              style={{ width: `${(s.done / Math.max(1, s.total)) * 100}%` }}
            />
          </div>
          <div
            className={cn(
              "mt-1 hidden truncate text-[11px] sm:block",
              s.step === current ? "text-foreground font-medium" : "text-muted-foreground",
            )}
          >
            {s.title}
          </div>
        </div>
      ))}
    </div>
  );
}

export function SessionRunner({ initial }: { initial: SessionState }) {
  const router = useRouter();
  const [state, setState] = useState<SessionState>(initial);
  const [busy, setBusy] = useState(false);
  const [paused, setPaused] = useState(initial.session.status === "PAUSED");
  const [confirmExit, setConfirmExit] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [confirmRestart, setConfirmRestart] = useState(false);
  /** The passed screen being looked at (index in `state.passed`); null on the current screen. */
  const [past, setPast] = useState<{ index: number; screen: PassedScreenData } | null>(null);
  const scrollBeforeLookingBack = useRef(0);
  const id = state.session.id;
  const flush = useSessionControl(id);

  const reload = useCallback(async () => {
    const next = await api<SessionState>(`/api/sessions/${id}`);
    setState(next);
    return next;
  }, [id]);

  // Finish automatically once every item is done.
  useEffect(() => {
    if (state.finished && state.session.status !== "COMPLETED" && !finishing) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- guard against double finish
      setFinishing(true);
      void (async () => {
        await flush("finish");
        await reload();
        setFinishing(false);
      })();
    }
  }, [state.finished, state.session.status, finishing, flush, reload]);

  const act = async (itemId: string, body: Record<string, unknown>, opts: { reload?: boolean } = {}) => {
    setBusy(true);
    try {
      const res = await api<{ feedback?: ExerciseFeedback; done: boolean; review?: { newAchievements?: string[]; isLeech?: boolean } }>(
        `/api/sessions/${id}/items/${itemId}`,
        { method: "POST", body },
      );
      if (res.review?.isLeech)
        toast.warning("This word keeps slipping away (leech)", {
          description: "It has been flagged as weak. Try the memory tip, personal notes or the AI tutor.",
        });
      if (opts.reload !== false) await reload();
      return res;
    } catch (e) {
      toast.error(errorMessage(e));
      await reload().catch(() => undefined);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const undo = async () => {
    setBusy(true);
    try {
      await api("/api/review/undo", { method: "POST", body: { sessionId: id } });
      // Re-open the undone flashcard item so it can be answered again.
      toast.success("Last review undone");
      setCanUndo(false);
      await reload();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const togglePause = async () => {
    const next = !paused;
    setPaused(next);
    await flush(next ? "pause" : "resume");
  };

  /** Show a screen already passed. Nothing in the session changes, and the current screen keeps its state. */
  const lookBack = async (index: number) => {
    const target = state.passed[index];
    if (!target || busy) return;
    setBusy(true);
    try {
      const query = target.reviewLogId ? `?review=${encodeURIComponent(target.reviewLogId)}` : "";
      const screen = await api<PassedScreenData>(`/api/sessions/${id}/items/${target.itemId}${query}`);
      if (!past) scrollBeforeLookingBack.current = window.scrollY;
      setPast({ index, screen });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const pastIndex = past?.index ?? null;
  const lastPast = state.passed.length - 1;
  const goBack = () => void lookBack((pastIndex ?? state.passed.length) - 1);
  const goForward = () => (pastIndex !== null && pastIndex < lastPast ? void lookBack(pastIndex + 1) : setPast(null));

  // A passed screen opens at its top; the current one comes back where it was scrolled to.
  const wasLookingBack = useRef(false);
  useLayoutEffect(() => {
    if (pastIndex !== null) window.scrollTo(0, 0);
    else if (wasLookingBack.current) window.scrollTo(0, scrollBeforeLookingBack.current);
    wasLookingBack.current = pastIndex !== null;
  }, [pastIndex]);

  const restart = async () => {
    setBusy(true);
    try {
      await api(`/api/sessions/${id}`, { method: "PATCH", body: { action: "restart" } });
      setPast(null);
      setCanUndo(false);
      setPaused(false);
      await reload();
      toast.success("Session restarted from the beginning");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const restartDialog = (
    <AlertDialog open={confirmRestart} onOpenChange={setConfirmRestart}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Restart this session?</AlertDialogTitle>
          <AlertDialogDescription>
            You will go through every step again from the beginning, with the same words. Your answers stay in your history, and your review
            dates do not change: words you already rated in this session are practice only.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => void restart()}>Restart</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  useShortcuts({
    escape: () => setConfirmExit(true),
    arrowleft: () => (past && past.index > 0 ? goBack() : false),
    arrowright: () => (past ? goForward() : false),
  });

  const current = state.current;
  const progress = state.session.totalItems ? state.session.doneItems / state.session.totalItems : 0;

  if (state.session.status === "COMPLETED" && state.summary) {
    return (
      <>
        <SessionSummaryView
          summary={state.summary}
          title={state.session.title}
          type={state.session.type}
          onRestart={state.canRestart ? () => setConfirmRestart(true) : undefined}
        />
        {restartDialog}
      </>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="bg-background/90 sticky top-0 z-20 border-b backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <Button variant="ghost" size="icon-sm" aria-label="Leave session" onClick={() => setConfirmExit(true)}>
            <X />
          </Button>
          <div className="min-w-0 flex-1">
            <div className="mb-1.5 flex items-center justify-between gap-2 text-[12.5px]">
              <span className="truncate font-medium">{state.session.title}</span>
              <span className="tabular text-muted-foreground shrink-0">
                {state.session.doneItems}/{state.session.totalItems}
              </span>
            </div>
            {state.steps.length > 1 ? (
              <StepProgress steps={state.steps} current={current?.step ?? null} />
            ) : (
              <div className="bg-muted h-1.5 overflow-hidden rounded-full">
                <div className="bg-primary h-full rounded-full transition-all" style={{ width: `${progress * 100}%` }} />
              </div>
            )}
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Back to the previous screen"
            title="Back to the previous screen"
            disabled={busy || paused || (pastIndex ?? state.passed.length) <= 0}
            onClick={goBack}
          >
            <ArrowLeft />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Restart session"
            title="Restart from the beginning"
            disabled={busy || !state.canRestart}
            onClick={() => setConfirmRestart(true)}
          >
            <RotateCcw />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={paused ? "Resume" : "Pause"} onClick={togglePause}>
            {paused ? <Play /> : <Pause />}
          </Button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 pt-6 pb-4 sm:pt-10">
        {paused ? (
          <div className="mx-auto mt-16 max-w-sm text-center">
            <Pause className="text-muted-foreground mx-auto size-10" />
            <h2 className="mt-4 text-xl font-semibold">Session paused</h2>
            <p className="text-muted-foreground mt-1 text-sm">Your progress is saved. You can close the browser and continue later.</p>
            <Button className="mt-6" size="lg" onClick={togglePause}>
              <Play /> Resume
            </Button>
          </div>
        ) : !current ? (
          <div className="text-muted-foreground mt-20 flex flex-col items-center gap-3">
            <Loader2 className="size-6 animate-spin" />
            Wrapping up your session…
          </div>
        ) : (
          <>
            {past && (
              <div>
                <p className="text-muted-foreground mb-4 text-center text-[12.5px] font-medium tracking-wide uppercase">
                  Looking back · {state.steps.find((s) => s.step === past.screen.step)?.title}
                </p>
                <PassedScreenView key={past.index} screen={past.screen} />
                <div className="from-background via-background to-background/0 sticky bottom-0 mt-4 flex items-center gap-2 bg-gradient-to-t pt-3 pb-[max(env(safe-area-inset-bottom),12px)]">
                  <Button
                    variant="outline"
                    size="lg"
                    className="h-12"
                    aria-label="Previous screen"
                    disabled={busy || past.index <= 0}
                    onClick={goBack}
                  >
                    <ChevronLeft />
                  </Button>
                  <Button
                    variant="outline"
                    size="lg"
                    className="h-12"
                    aria-label="Next screen"
                    disabled={busy || past.index >= lastPast}
                    onClick={goForward}
                  >
                    <ChevronRight />
                  </Button>
                  <Button size="lg" className="h-12 flex-1 text-[15px]" disabled={busy} onClick={() => setPast(null)}>
                    Continue learning <ArrowRight />
                  </Button>
                </div>
              </div>
            )}
            {/* Stays mounted while looking back, so a half-typed answer is still there afterwards. */}
            <ShortcutsActive value={!past}>
              <div key={current.id} className={cn(past && "hidden")}>
                {current.step && (
                  <p className="text-muted-foreground mb-4 text-center text-[12.5px] font-medium tracking-wide uppercase">
                    {state.steps.find((s) => s.step === current.step)?.title}
                    {current.introduce && !current.introduce.revisit && ` · group ${current.introduce.group}`}
                  </p>
                )}

                {current.introduce && (
                  <IntroduceItem
                    view={current.introduce.vocabulary}
                    revisit={current.introduce.revisit}
                    busy={busy}
                    introduced={state.introduced ?? []}
                    extraQueued={(state.extraPractice ?? []).includes(current.introduce.vocabulary.id)}
                    onContinue={() => act(current.id, { action: "complete" })}
                    onKnown={() => act(current.id, { action: "known" })}
                    onExtra={async () => {
                      if (await act(current.id, { action: "extra" }))
                        toast.success("Added to practice", {
                          description: "An extra exercise for this word is waiting at the end of the session.",
                        });
                    }}
                  />
                )}

                {current.flashcard && (
                  <Flashcard
                    key={current.flashcard.cardId + current.id}
                    card={current.flashcard}
                    busy={busy}
                    canUndo={canUndo}
                    onUndo={undo}
                    onRate={async (rating, meta) => {
                      const r = await act(current.id, {
                        action: "review",
                        rating,
                        clientRequestId: requestId(),
                        durationMs: meta.durationMs,
                        expectedVersion: current.flashcard!.version,
                        variant: meta.variant,
                      });
                      // Practice only: there is no review to undo.
                      if (r) setCanUndo(!!r.review);
                    }}
                  />
                )}

                {current.missingCard && (
                  <div className="text-center">
                    <p className="text-muted-foreground">This card is not available (the word may have been marked as known).</p>
                    <Button className="mt-4" onClick={() => act(current.id, { action: "skip" })}>
                      Continue
                    </Button>
                  </div>
                )}

                {current.reviewBlock &&
                  (current.reviewBlock.card ? (
                    <>
                      <p className="text-muted-foreground tabular mb-3 text-center text-[13px]">
                        {current.reviewBlock.remaining} card{current.reviewBlock.remaining === 1 ? "" : "s"} left in this review block
                      </p>
                      <Flashcard
                        key={current.reviewBlock.card.cardId + current.reviewBlock.card.version}
                        card={current.reviewBlock.card}
                        busy={busy}
                        canUndo={canUndo}
                        onUndo={undo}
                        onRate={async (rating, meta) => {
                          const card = current.reviewBlock!.card!;
                          const r = await act(current.id, {
                            action: "review",
                            rating,
                            cardId: card.cardId,
                            clientRequestId: requestId(),
                            durationMs: meta.durationMs,
                            expectedVersion: card.version,
                            variant: meta.variant,
                          });
                          if (r) setCanUndo(true);
                        }}
                      />
                    </>
                  ) : (
                    <div className="bg-card mx-auto max-w-md rounded-3xl border p-8 text-center">
                      <Hourglass className="text-primary mx-auto size-8" />
                      <h2 className="mt-3 text-lg font-semibold">Reviews done for now</h2>
                      <p className="text-muted-foreground mt-1 text-sm">
                        {current.reviewBlock.waiting
                          ? `${current.reviewBlock.waiting} card(s) are in short learning steps and will come back in a few minutes on the Review page.`
                          : "All due cards in this block are reviewed."}
                      </p>
                      <Button className="mt-5" onClick={() => act(current.id, { action: "finish-block" })} disabled={busy}>
                        Continue to the next step
                      </Button>
                    </div>
                  ))}

                {current.exercise && (
                  <ExerciseCard
                    key={current.id}
                    exercise={current.exercise}
                    optional={current.optional}
                    onSubmit={async (answer, meta) => {
                      const r = await act(
                        current.id,
                        { action: "answer", answer, clientRequestId: requestId(), hintUsed: meta.hintUsed, responseMs: meta.responseMs },
                        { reload: false },
                      );
                      return r?.feedback;
                    }}
                    onSelfAssess={async (correct, answer, meta) => {
                      await act(
                        current.id,
                        {
                          action: "self",
                          correct,
                          answer,
                          clientRequestId: requestId(),
                          hintUsed: meta.hintUsed,
                          responseMs: meta.responseMs,
                        },
                        { reload: false },
                      );
                    }}
                    onAiEvaluate={async (answer) => {
                      try {
                        const r = await api<{ evaluation: AiEvaluation }>(`/api/sessions/${id}/evaluate`, {
                          method: "POST",
                          body: { itemId: current.id, answer, clientRequestId: requestId() },
                        });
                        return r.evaluation;
                      } catch (e) {
                        toast.error(errorMessage(e), { description: "You can still compare with the model answer and assess yourself." });
                        return null;
                      }
                    }}
                    onSkip={() => act(current.id, { action: "skip" })}
                    onContinue={() => void reload()}
                  />
                )}
              </div>
            </ShortcutsActive>
          </>
        )}
      </main>

      {restartDialog}
      <AlertDialog open={confirmExit} onOpenChange={setConfirmExit}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave this session?</AlertDialogTitle>
            <AlertDialogDescription>
              Your progress is saved automatically. You can resume exactly where you left off from Today&apos;s Learning or the dashboard.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep learning</AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                await flush("pause");
                router.push("/");
              }}
            >
              Pause & leave
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Favorite toggle for the learning screen (same endpoint as the library detail page). */
function FavoriteButton({ id, initial }: { id: string; initial: boolean }) {
  const [fav, setFav] = useState(initial);
  return (
    <Button
      size="icon-sm"
      variant="outline"
      aria-label={fav ? "Remove from favorites" : "Add to favorites"}
      aria-pressed={fav}
      onClick={async () => {
        setFav(!fav);
        try {
          await api(`/api/vocabulary/${id}/actions`, { method: "POST", body: { action: "favorite", value: !fav } });
        } catch (e) {
          setFav(fav);
          toast.error(errorMessage(e));
        }
      }}
    >
      <Heart className={cn(fav && "fill-status-weak text-status-weak")} />
    </Button>
  );
}

/**
 * Read-only previous/next browser over the words already introduced in this session,
 * so the learner can look back without changing the session's position.
 */
function IntroducedBrowser({ ids, open, onOpenChange }: { ids: string[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [index, setIndex] = useState(ids.length - 1);
  const [views, setViews] = useState<Record<string, VocabularyView>>({});
  const [error, setError] = useState<string | null>(null);
  const id = ids[index];
  useEffect(() => {
    if (!open || !id || views[id]) return;
    let cancelled = false;
    api<{ view: VocabularyView }>(`/api/vocabulary/${id}`)
      .then((r) => !cancelled && setViews((v) => ({ ...v, [id]: r.view })))
      .catch((e) => !cancelled && setError(errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [open, id, views]);
  const view = id ? views[id] : undefined;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Words from this session</DialogTitle>
          <DialogDescription>
            Word {index + 1} of {ids.length}. Looking back does not change your place in the session.
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center justify-between gap-2">
          <Button variant="outline" size="sm" disabled={index <= 0} onClick={() => setIndex((i) => i - 1)}>
            <ChevronLeft /> Previous
          </Button>
          <Button variant="outline" size="sm" disabled={index >= ids.length - 1} onClick={() => setIndex((i) => i + 1)}>
            Next <ChevronRight />
          </Button>
        </div>
        {error ? (
          <p className="text-destructive text-sm">{error}</p>
        ) : view ? (
          <VocabularyLearningView view={view} mode="learn" />
        ) : (
          <div className="text-muted-foreground flex items-center gap-2 py-10 text-sm">
            <Loader2 className="size-4 animate-spin" /> Loading…
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function IntroduceItem({
  view,
  revisit,
  busy,
  introduced,
  extraQueued,
  onContinue,
  onKnown,
  onExtra,
}: {
  view: VocabularyView;
  revisit: boolean;
  busy: boolean;
  introduced: string[];
  extraQueued: boolean;
  onContinue: () => void;
  onKnown: () => void;
  onExtra: () => void;
}) {
  const [browsing, setBrowsing] = useState(false);
  const previous = introduced.filter((x) => x !== view.id);
  useShortcuts({
    enter: () => {
      if (!busy && !browsing) onContinue();
    },
  });
  return (
    <div className="mx-auto max-w-2xl">
      <div className="bg-card rounded-3xl border p-6 shadow-[0_1px_3px_rgb(0_0_0/0.04),0_8px_24px_-12px_rgb(0_0_0/0.08)] sm:p-8">
        {revisit && (
          <p className="bg-status-weak/8 text-status-weak mb-4 rounded-xl px-3 py-2 text-[13px]">
            You&apos;ve found this word difficult. Read it again slowly — notice the examples, collocations and common mistakes.
          </p>
        )}
        <VocabularyLearningView
          view={view}
          mode="learn"
          actions={
            <>
              <FavoriteButton id={view.id} initial={view.isFavorite} />
              <Button size="sm" variant="outline" disabled={busy || extraQueued} onClick={onExtra}>
                <Dumbbell /> {extraQueued ? "Extra practice added" : "Practise more"}
              </Button>
            </>
          }
        />
      </div>
      {previous.length > 0 && (
        <>
          <div className="mt-3 flex justify-start">
            <Button variant="ghost" size="sm" onClick={() => setBrowsing(true)}>
              <ChevronLeft /> Previous words ({previous.length})
            </Button>
          </div>
          {browsing && <IntroducedBrowser ids={previous} open={browsing} onOpenChange={setBrowsing} />}
        </>
      )}
      <div className="from-background via-background to-background/0 sticky bottom-0 mt-4 flex items-center gap-2 bg-gradient-to-t pt-3 pb-[max(env(safe-area-inset-bottom),12px)]">
        {!revisit && (
          <Button
            variant="outline"
            size="lg"
            className="h-12"
            onClick={onKnown}
            disabled={busy}
            title="Skip introduction: recognition is scheduled as known; production is checked later"
          >
            <Check />
            <span>
              I <span className="hidden sm:inline">already </span>know this
            </span>
          </Button>
        )}
        <Button size="lg" className="h-12 flex-1 text-[15px]" onClick={onContinue} disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <CheckCircle2 />}
          {revisit ? (
            "Continue"
          ) : (
            <span>
              Got it — practise<span className="hidden sm:inline"> this word</span>
            </span>
          )}
          <Kbd className="ml-1 hidden sm:inline-flex">Enter</Kbd>
        </Button>
      </div>
      <p className="text-muted-foreground mt-1 text-center text-[12px]">
        <Link href={`/library/${view.id}`} target="_blank" className="hover:underline">
          Open the full entry in a new tab
        </Link>
      </p>
    </div>
  );
}
