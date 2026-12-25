"use client";

import { Check, ChevronDown, Eye, Lightbulb, Loader2, Undo2, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/learn/kbd";
import { usePreferences } from "@/components/preferences";
import { AudioButton, hasLongWord, Highlighted, PosLabel } from "@/components/vocab/primitives";
import { VocabularyLearningView } from "@/components/vocab/vocabulary-view";
import { useSpeech } from "@/hooks/use-speech";
import { useShortcuts } from "@/hooks/use-shortcuts";
import { gradeTextAnswer } from "@/lib/practice/grading";
import type { CardAnswer, CardFront } from "@/server/session/card-view";
import type { IntervalPreview } from "@/server/srs/fsrs";
import type { VocabularyView } from "@/server/vocabulary/queries";

export interface FlashcardData {
  cardId: string;
  version: number;
  state: number;
  reps: number;
  lapses: number;
  isLeech: boolean;
  front: CardFront;
  answer: CardAnswer;
  intervals: IntervalPreview[];
  /** Already rated in this session, then reopened by Restart: the rating changes nothing. */
  practiceOnly?: boolean;
  vocabulary: VocabularyView;
}

const RATING_STYLE: Record<number, string> = {
  1: "border-status-weak/40 hover:bg-status-weak/10 text-status-weak",
  2: "border-warning/40 hover:bg-warning/10 text-warning",
  3: "border-primary/40 hover:bg-primary/10 text-primary",
  4: "border-status-active/40 hover:bg-status-active/10 text-status-active",
};

const RATING_LABEL: Record<number, string> = { 1: "Again", 2: "Hard", 3: "Good", 4: "Easy" };

/**
 * Flashcard with active recall: the answer stays hidden until an attempt or an
 * explicit reveal. Ratings show predicted next intervals before submission.
 */
export function Flashcard({
  card,
  onRate,
  onUndo,
  busy,
  canUndo,
  past,
}: {
  card: FlashcardData;
  /** Looking back at a card already rated: the answer is shown and nothing can be rated. */
  past?: { rating: number | null };
  onRate?: (rating: 1 | 2 | 3 | 4, meta: { durationMs: number; variant: string }) => void;
  onUndo?: () => void;
  busy?: boolean;
  canUndo?: boolean;
}) {
  const prefs = usePreferences();
  const { speak } = useSpeech();
  const [revealed, setRevealed] = useState(!!past);
  const [typed, setTyped] = useState("");
  const [checked, setChecked] = useState<null | { correct: boolean; typo: boolean; wrongForm: boolean }>(null);
  const [hint, setHint] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const started = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const f = card.front;
  const production = f.kind === "PRODUCTION";

  useEffect(() => {
    started.current = Date.now();
    if (past) return;
    if (f.variant === "LISTEN" && f.audioText) speak(f.audioText);
    else if (prefs.autoPlayPronunciation && f.kind === "RECOGNITION" && f.audioText) speak(f.audioText);
    if (production) inputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once per card
  }, [card.cardId]);

  const reveal = () => {
    if (revealed) return;
    if (production && typed.trim()) {
      const r = gradeTextAnswer(typed, card.answer.accepted, { tolerance: "LENIENT", otherForms: card.answer.otherForms });
      setChecked({ correct: r.correct, typo: r.typo, wrongForm: r.wrongForm });
    }
    setRevealed(true);
  };

  const rate = (rating: 1 | 2 | 3 | 4) => {
    if (!revealed || busy || !onRate) return;
    // eslint-disable-next-line react-hooks/purity -- runs in an event handler, not during render
    onRate(rating, { durationMs: Date.now() - started.current, variant: f.variant });
  };

  useShortcuts({
    space: () => (revealed ? undefined : reveal()),
    enter: () => (revealed ? undefined : reveal()),
    "1": () => rate(1),
    "2": () => rate(2),
    "3": () => rate(3),
    "4": () => rate(4),
    // Before the reveal, P must not give away the answer on production-style prompts.
    p: () => {
      if (revealed || f.kind === "RECOGNITION") speak(card.answer.headword);
      else if (f.variant === "LISTEN" && f.audioText) speak(f.audioText);
    },
    "mod+z": () => {
      if (!canUndo || !onUndo) return false;
      onUndo();
    },
  });

  const suggested = useMemo(() => (checked ? (checked.correct ? (checked.typo ? 2 : 3) : 1) : null), [checked]);

  return (
    <div className="mx-auto w-full max-w-2xl">
      <motion.div
        key={card.cardId}
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: "easeOut" }}
        className="bg-card rounded-3xl border p-6 shadow-[0_1px_3px_rgb(0_0_0/0.04),0_8px_24px_-12px_rgb(0_0_0/0.08)] sm:p-8"
      >
        <div className="text-muted-foreground mb-5 flex items-center justify-between gap-2 text-[12.5px]">
          <span className="bg-muted rounded-full px-2.5 py-1 font-medium">{f.variantLabel}</span>
          <span className="flex items-center gap-2">
            {card.isLeech && <span className="bg-status-weak/12 text-status-weak rounded-full px-2 py-0.5 font-medium">Leech</span>}
            {past
              ? null
              : card.state === 0
                ? "New card"
                : `${card.reps} review${card.reps === 1 ? "" : "s"} · ${card.lapses} lapse${card.lapses === 1 ? "" : "s"}`}
          </span>
        </div>

        {/* Prompt */}
        <div className="min-h-[150px] text-center">
          {f.kind === "RECOGNITION" && f.variant !== "CONTEXT" && (
            <>
              {f.headword ? (
                <h2 className={cn("headword font-medium wrap-anywhere sm:text-6xl", hasLongWord(f.headword) ? "text-[32px]" : "text-5xl")}>
                  {f.headword}
                </h2>
              ) : (
                <p className="text-muted-foreground text-[15px]">Listen and recall the word and its meaning</p>
              )}
              <div className="mt-4 flex items-center justify-center gap-2">
                {(f.headword || revealed) && f.ipa && (
                  <span className="font-ipa text-muted-foreground text-lg">
                    {f.ipa[prefs.preferredAccent === "UK" ? "uk" : "us"] ?? f.ipa.us}
                  </span>
                )}
                {f.audioText && <AudioButton text={f.audioText} size="icon" variant="outline" className="rounded-full" />}
              </div>
              <p className="text-muted-foreground mt-5 text-[14px]">What does it mean? Recall the Vietnamese meaning, then reveal.</p>
            </>
          )}
          {f.variant === "CONTEXT" && (
            <>
              <p className="mx-auto max-w-xl text-xl leading-relaxed text-pretty sm:text-[22px]">
                <Highlighted text={f.sentence ?? ""} highlights={f.highlights ?? []} />
              </p>
              {f.audioText && <AudioButton text={f.audioText} label="Play sentence" className="mt-2" />}
              <p className="text-muted-foreground mt-4 text-[14px]">What does the highlighted word mean in this context?</p>
            </>
          )}
          {production && (
            <div className="space-y-4">
              {f.meaningVi && (
                <p className="text-xl font-medium text-balance sm:text-2xl" lang="vi">
                  {f.meaningVi}
                </p>
              )}
              {f.definitionEn && <p className="text-lg leading-relaxed text-pretty">{f.definitionEn}</p>}
              {f.cloze && (
                <div className="bg-muted/60 mx-auto max-w-xl rounded-2xl px-4 py-3 text-left">
                  <p className="text-[16px] leading-relaxed">
                    {revealed ? (
                      <Highlighted
                        text={f.cloze.replace(/_____/, card.answer.clozeAnswer ?? "_____")}
                        highlights={card.answer.clozeAnswer ? [card.answer.clozeAnswer] : []}
                      />
                    ) : (
                      f.cloze
                    )}
                  </p>
                  {f.clozeVi && (
                    <p className="text-muted-foreground mt-1.5 text-[14px]" lang="vi">
                      {f.clozeVi}
                    </p>
                  )}
                </div>
              )}
              <div className="text-muted-foreground flex items-center justify-center gap-1.5 text-[13px]">
                <PosLabel pos={f.partOfSpeech} />
              </div>
              {!revealed && (
                <form
                  className="mx-auto flex max-w-sm gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    reveal();
                  }}
                >
                  <Input
                    ref={inputRef}
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    placeholder="Type the English word (optional)"
                    aria-label="Your answer"
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    className="h-10 text-center text-[15px]"
                  />
                </form>
              )}
              {!revealed && prefs.showHints && (
                <button
                  type="button"
                  onClick={() => setHint(true)}
                  className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-[13px]"
                  disabled={hint}
                >
                  <Lightbulb className="size-3.5" /> {hint ? <span className="font-mono tracking-wider">{f.hint}</span> : "Show hint"}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Answer */}
        <AnimatePresence initial={false}>
          {revealed && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2 }}
              className="overflow-hidden"
            >
              <div className="mt-6 border-t pt-6 text-center">
                {checked && (
                  <div
                    className={cn(
                      "mx-auto mb-4 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-medium",
                      checked.correct ? "bg-success/12 text-success" : "bg-status-weak/12 text-status-weak",
                    )}
                  >
                    {checked.correct ? <Check className="size-4" /> : <X className="size-4" />}
                    {checked.correct
                      ? checked.typo
                        ? "Correct, with a small typo"
                        : "Correct"
                      : checked.wrongForm
                        ? "Right word, wrong form"
                        : `You typed "${typed}"`}
                  </div>
                )}
                <div className="flex items-center justify-center gap-2">
                  <h3
                    className={cn(
                      "headword min-w-0 font-medium wrap-anywhere sm:text-4xl",
                      hasLongWord(card.answer.headword) ? "text-[28px]" : "text-4xl",
                    )}
                  >
                    {card.answer.headword}
                  </h3>
                  <AudioButton text={card.answer.headword} />
                </div>
                {card.answer.clozeAnswer && card.answer.clozeAnswer.toLowerCase() !== card.answer.headword.toLowerCase() && (
                  <p className="text-muted-foreground mt-1 text-[13.5px]">
                    In the sentence: <span className="text-foreground font-medium">{card.answer.clozeAnswer}</span>
                  </p>
                )}
                <p className="mt-3 text-lg font-medium text-balance" lang="vi">
                  {card.answer.meaningVi}
                </p>
                <p className="text-muted-foreground mt-1 text-[14.5px]">{card.answer.definitionEn}</p>
                <button
                  type="button"
                  onClick={() => setShowDetails((s) => !s)}
                  className="text-primary mt-4 inline-flex items-center gap-1 text-[13px] font-medium hover:underline"
                  aria-expanded={showDetails}
                >
                  {showDetails ? "Hide" : "Show"} full vocabulary details{" "}
                  <ChevronDown className={cn("size-3.5 transition-transform", showDetails && "rotate-180")} />
                </button>
              </div>
              {showDetails && (
                <div className="mt-5 border-t pt-6 text-left">
                  <VocabularyLearningView view={card.vocabulary} mode="reveal" />
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

      {past?.rating && (
        <p className="text-muted-foreground mt-3 text-center text-[13px]">
          You rated this card <span className="text-foreground font-medium">{RATING_LABEL[past.rating]}</span>.
        </p>
      )}

      {/* Controls */}
      {!past && (
        <div className="from-background via-background to-background/0 sticky bottom-0 mt-4 bg-gradient-to-t pt-3 pb-[max(env(safe-area-inset-bottom),12px)]">
          {!revealed ? (
            <div className="flex items-center gap-2">
              {canUndo && onUndo && (
                <Button variant="ghost" size="lg" onClick={onUndo} aria-label="Undo last answer" title="Undo (Ctrl/⌘ Z)">
                  <Undo2 />
                </Button>
              )}
              <Button size="lg" className="h-12 flex-1 text-[15px]" onClick={reveal}>
                <Eye /> {production && typed.trim() ? "Check answer" : "Show answer"}{" "}
                <Kbd className="ml-1 hidden sm:inline-flex">Space</Kbd>
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-4 gap-2" role="group" aria-label="How well did you remember?">
              {card.intervals.map((iv) => (
                <button
                  key={iv.rating}
                  type="button"
                  disabled={busy}
                  onClick={() => rate(iv.rating as 1 | 2 | 3 | 4)}
                  className={cn(
                    "bg-card focus-visible:ring-ring flex flex-col items-center gap-0.5 rounded-xl border px-1 py-2.5 transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:opacity-60",
                    RATING_STYLE[iv.rating],
                    suggested === iv.rating && "ring-2 ring-current/40",
                  )}
                >
                  <span className="text-[14px] font-semibold">{busy ? <Loader2 className="size-4 animate-spin" /> : iv.label}</span>
                  {!card.practiceOnly && <span className="tabular text-[12px] opacity-80">{iv.intervalLabel}</span>}
                  <Kbd className="mt-0.5 hidden sm:inline-flex">{iv.rating}</Kbd>
                </button>
              ))}
            </div>
          )}
          {revealed && card.practiceOnly && (
            <p className="text-muted-foreground mt-2 text-center text-[12.5px]">
              Practice only: you already rated this word, so its review date stays the same.
            </p>
          )}
          <p className="text-muted-foreground mt-2 hidden text-center text-[11.5px] sm:block">
            <Kbd>Space</Kbd> reveal · <Kbd>1</Kbd>–<Kbd>4</Kbd> rate · <Kbd>P</Kbd> pronunciation · <Kbd>⌘/Ctrl Z</Kbd> undo
          </p>
        </div>
      )}
    </div>
  );
}
