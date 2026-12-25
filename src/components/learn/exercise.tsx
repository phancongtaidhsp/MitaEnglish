"use client";

import {
  ArrowRight,
  Bot,
  Check,
  Lightbulb,
  Loader2,
  Mic,
  MicOff,
  SkipForward,
  Snail,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  X,
} from "lucide-react";
import Link from "next/link";
import { motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Kbd } from "@/components/learn/kbd";
import { usePreferences } from "@/components/preferences";
import { AudioButton, Highlighted } from "@/components/vocab/primitives";
import { useSpeech } from "@/hooks/use-speech";
import { useSpeechRecognition } from "@/hooks/use-speech-recognition";
import { useShortcuts } from "@/hooks/use-shortcuts";
import { diffWords } from "@/lib/practice/grading";
import { EXERCISE_META, type ExerciseFeedback, type ExercisePublic } from "@/lib/practice/types";

export interface SubmitMeta {
  hintUsed: boolean;
  responseMs: number;
}

export interface AiEvaluation {
  isCorrect: boolean;
  score: number;
  grammarScore?: number;
  vocabularyScore?: number;
  naturalnessScore?: number;
  correctedSentence?: string;
  correctedTranslation?: string;
  explanationVietnamese: string;
  mistakes: { original: string; correction: string; explanationVietnamese: string }[];
  betterAlternatives: string[];
  targetWordUsedCorrectly: boolean;
}

/** Sentence-completion types that share the blanks UI and grading. */
const BLANK_TYPES = new Set(["FILL_BLANK", "WORKPLACE_CLOZE", "CONVERSATION", "IELTS_CLOZE"]);

const CHOICE_TYPES = new Set([
  "MCQ_MEANING",
  "MCQ_WORD",
  "MCQ_DEFINITION",
  "CONTEXT_SELECTION",
  "SYNONYM_CHOICE",
  "WORD_FAMILY",
  "READING",
]);
const SUBJECTIVE_TYPES = new Set([
  "TRANSLATE_VI_EN",
  "TRANSLATE_EN_VI",
  "SENTENCE_BUILD",
  "WORKPLACE_SIM",
  "IELTS_SPEAKING",
  "IELTS_WRITING",
  "SPEAK_REPEAT",
]);

function FeedbackPanel({ feedback, exercise }: { feedback: ExerciseFeedback; exercise: ExercisePublic }) {
  const prefs = usePreferences();
  const ok = feedback.correct === true;
  const question = encodeURIComponent(`Bài tập: ${exercise.instruction}. Đáp án đúng: ${feedback.expected}.`);
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      role="status"
      className={cn(
        "mt-5 rounded-2xl border px-4 py-3.5",
        ok ? "border-success/30 bg-success/8" : "border-status-weak/30 bg-status-weak/8",
      )}
    >
      <div className={cn("flex items-center gap-2 font-semibold", ok ? "text-success" : "text-status-weak")}>
        {ok ? <Check className="size-5" /> : <X className="size-5" />}
        {ok ? (feedback.typo ? "Correct — watch the spelling" : "Correct!") : feedback.wrongForm ? "Right word, wrong form" : "Not quite"}
      </div>
      {feedback.expected && (!ok || feedback.typo) && (
        <p className="mt-1.5 text-[14.5px]">
          {feedback.typo ? "Exact spelling: " : "Correct answer: "}
          <span className="font-semibold">{feedback.expected}</span>
        </p>
      )}
      {feedback.wrongForm && (
        <p className="text-muted-foreground mt-1 text-[13.5px]" lang="vi">
          Bạn nhớ đúng từ nhưng dạng từ chưa phù hợp với ngữ pháp của câu (thì, số ít/số nhiều, loại từ).
        </p>
      )}
      {feedback.explanationVi && (
        <p className="text-foreground/85 mt-2 text-[14px] leading-relaxed whitespace-pre-line" lang="vi">
          {feedback.explanationVi}
        </p>
      )}
      {!ok && prefs.aiEnabled && (
        <Link
          href={`/tutor?task=mistake&q=${question}${exercise.vocabularyId ? `&v=${exercise.vocabularyId}` : ""}`}
          className="text-primary mt-2 inline-flex items-center gap-1 text-[13px] font-medium hover:underline"
          target="_blank"
        >
          <Bot className="size-3.5" /> Ask the AI tutor to explain
        </Link>
      )}
    </motion.div>
  );
}

function ScorePill({ label, value }: { label: string; value?: number }) {
  if (value === undefined) return null;
  return (
    <div className="rounded-lg border px-2.5 py-1.5 text-center">
      <div className="text-muted-foreground text-[11px]">{label}</div>
      <div className="tabular text-[15px] font-semibold">{value}</div>
    </div>
  );
}

function AiEvaluationView({ evaluation }: { evaluation: AiEvaluation }) {
  const corrected = evaluation.correctedSentence ?? evaluation.correctedTranslation;
  return (
    <div className="bg-card mt-4 rounded-2xl border px-4 py-4">
      <div className="text-primary flex items-center gap-2 text-[13px] font-medium">
        <Sparkles className="size-4" /> AI feedback{" "}
        <span className="text-muted-foreground font-normal">· formative, not an official IELTS score</span>
      </div>
      <div className="mt-3 grid grid-cols-4 gap-2">
        <ScorePill label="Overall" value={evaluation.score} />
        <ScorePill label="Grammar" value={evaluation.grammarScore} />
        <ScorePill label="Vocabulary" value={evaluation.vocabularyScore} />
        <ScorePill label="Naturalness" value={evaluation.naturalnessScore} />
      </div>
      {corrected && (
        <p className="mt-3 text-[14.5px]">
          <span className="text-muted-foreground">Improved: </span>
          {corrected}
        </p>
      )}
      <p className="mt-2 text-[14px] leading-relaxed whitespace-pre-line" lang="vi">
        {evaluation.explanationVietnamese}
      </p>
      {evaluation.mistakes.length > 0 && (
        <ul className="mt-3 space-y-2 text-[13.5px]">
          {evaluation.mistakes.map((m, i) => (
            <li key={i} className="bg-muted/60 rounded-lg px-3 py-2">
              <span className="decoration-status-weak/60 line-through">{m.original}</span> →{" "}
              <span className="font-medium">{m.correction}</span>
              <p className="text-muted-foreground mt-0.5" lang="vi">
                {m.explanationVietnamese}
              </p>
            </li>
          ))}
        </ul>
      )}
      {evaluation.betterAlternatives.length > 0 && (
        <div className="mt-3 text-[13.5px]">
          <div className="text-muted-foreground">More natural alternatives:</div>
          <ul className="mt-1 list-disc pl-5">
            {evaluation.betterAlternatives.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function SpeechInput({ onText, expected }: { onText: (t: string) => void; expected?: string }) {
  const prefs = usePreferences();
  const rec = useSpeechRecognition(prefs.preferredAccent === "UK" ? "en-GB" : "en-US");
  const last = useRef("");
  useEffect(() => {
    if (rec.transcript && rec.transcript !== last.current) {
      last.current = rec.transcript;
      onText(rec.transcript);
    }
  }, [rec.transcript, onText]);
  const diff = expected && rec.transcript ? diffWords(expected, rec.transcript) : null;
  if (!rec.supported) {
    return (
      <p className="text-muted-foreground text-[12.5px]">Speech recognition is not available in this browser — type your answer instead.</p>
    );
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant={rec.listening ? "destructive" : "outline"} size="sm" onClick={rec.listening ? rec.stop : rec.start}>
          {rec.listening ? <MicOff /> : <Mic />} {rec.listening ? "Stop" : "Speak"}
        </Button>
        {rec.interim && <span className="text-muted-foreground text-[13px] italic">{rec.interim}</span>}
      </div>
      <p className="text-muted-foreground text-[11.5px]">
        Your browser may send audio to its speech service for transcription. VocabFlow does not record or store audio.
      </p>
      {rec.error && <p className="text-destructive text-[12.5px]">{rec.error}</p>}
      {diff && (
        <div className="bg-muted/40 rounded-xl border px-3 py-2.5 text-[14px]">
          <div className="text-muted-foreground text-[12px]">Expected (green = recognised, red = missing)</div>
          <p className="mt-1 leading-relaxed">
            {diff.expected.map((w, i) => (
              <span key={i} className={cn("mr-1", diff.matchedFlags[i] ? "text-success" : "text-status-weak underline decoration-dotted")}>
                {w}
              </span>
            ))}
          </p>
          <div className="text-muted-foreground mt-1.5 text-[12px]">
            Recognised: “{rec.transcript}”{diff.extra.length > 0 && <> · extra words: {diff.extra.join(", ")}</>} ·{" "}
            {Math.round(diff.accuracy * 100)}% of words matched
          </div>
          <div className="text-muted-foreground mt-1 text-[11.5px]">Transcript matching is not a phonetic pronunciation assessment.</div>
        </div>
      )}
    </div>
  );
}

/** An exercise already answered, shown again as the learner left it. */
export interface PastAnswer {
  answer: string | null;
  feedback: ExerciseFeedback | null;
  aiFeedback: AiEvaluation | null;
}

/** Answers are stored as text: options, blanks and pairs as JSON. */
function parseStored<T>(answer: string | null | undefined, valid: (v: unknown) => boolean): T | null {
  if (!answer) return null;
  try {
    const v: unknown = JSON.parse(answer);
    return valid(v) ? (v as T) : null;
  } catch {
    return null;
  }
}

/**
 * Renders any exercise type. Objective answers are graded by the server; open
 * answers can be evaluated by AI (when configured) or self-assessed against model answers.
 */
export function ExerciseCard({
  exercise,
  optional,
  onSubmit,
  onSelfAssess,
  onAiEvaluate,
  onSkip,
  onContinue,
  past,
}: {
  exercise: ExercisePublic;
  optional?: boolean;
  onSubmit?: (answer: unknown, meta: SubmitMeta) => Promise<ExerciseFeedback | undefined>;
  onSelfAssess?: (correct: boolean, answer: string, meta: SubmitMeta) => Promise<void>;
  onAiEvaluate?: (answer: string) => Promise<AiEvaluation | null>;
  onSkip?: () => void;
  onContinue?: () => void;
  /** Looking back: read-only, nothing can be answered or changed. */
  past?: PastAnswer;
}) {
  const prefs = usePreferences();
  const { speak } = useSpeech();
  const d = exercise.data as Record<string, unknown>;
  const type = exercise.type;
  const options = (d.options as string[] | undefined) ?? [];
  const [choice, setChoice] = useState<number | null>(() =>
    CHOICE_TYPES.has(type) ? parseStored<number>(past?.answer, (v) => typeof v === "number") : null,
  );
  const [text, setText] = useState(past ? (past.answer ?? "") : type === "ERROR_CORRECTION" ? String(d.incorrect ?? "") : "");
  const blanksCount = Number(d.blanks ?? 0);
  const [blanks, setBlanks] = useState<string[]>(
    () => parseStored<string[]>(past?.answer, Array.isArray) ?? Array.from({ length: blanksCount }, () => ""),
  );
  const [pairs, setPairs] = useState<(number | null)[]>(
    () => parseStored<(number | null)[]>(past?.answer, Array.isArray) ?? ((d.left as string[]) ?? []).map(() => null),
  );
  const [activeLeft, setActiveLeft] = useState<number | null>(null);
  const [hintUsed, setHintUsed] = useState(false);
  const [feedback, setFeedback] = useState<ExerciseFeedback | null>(past?.feedback ?? null);
  const [evaluation, setEvaluation] = useState<AiEvaluation | null>(past?.aiFeedback ?? null);
  const [busy, setBusy] = useState(false);
  const [assessed, setAssessed] = useState(!!past);
  /** Inputs are closed once answered, and always when looking back. */
  const locked = !!feedback || !!past;
  const started = useRef(0);
  const firstInput = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const subjective = SUBJECTIVE_TYPES.has(type);
  const done = feedback !== null && (!subjective || assessed);

  useEffect(() => {
    started.current = Date.now();
    if (past) return;
    if (type === "DICTATION" && d.audioText) speak(String(d.audioText));
    firstInput.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per exercise
  }, []);

  const meta = (): SubmitMeta => ({ hintUsed, responseMs: Date.now() - started.current });

  const canSubmit = useMemo(() => {
    if (CHOICE_TYPES.has(type)) return choice !== null;
    if (BLANK_TYPES.has(type)) return blanks.some((b) => b.trim());
    if (type === "MATCHING") return pairs.every((p) => p !== null);
    return text.trim().length > 0;
  }, [type, choice, blanks, pairs, text]);

  const submit = async (overrideChoice?: number) => {
    if (busy || locked || !onSubmit) return;
    if (overrideChoice !== undefined) setChoice(overrideChoice);
    const c = overrideChoice ?? choice;
    const answer = CHOICE_TYPES.has(type) ? c : BLANK_TYPES.has(type) ? blanks : type === "MATCHING" ? pairs : text;
    if (!CHOICE_TYPES.has(type) && !canSubmit) return;
    if (CHOICE_TYPES.has(type) && c === null) return;
    setBusy(true);
    try {
      const fb = await onSubmit(answer, meta());
      if (fb) setFeedback(fb);
    } finally {
      setBusy(false);
    }
  };

  const selfAssess = async (correct: boolean) => {
    if (!onSelfAssess) return;
    setBusy(true);
    try {
      await onSelfAssess(correct, text, meta());
      setAssessed(true);
    } finally {
      setBusy(false);
    }
  };

  const aiEvaluate = async () => {
    if (!onAiEvaluate) return;
    setBusy(true);
    try {
      const ev = await onAiEvaluate(text);
      if (ev) {
        setEvaluation(ev);
        setAssessed(true);
      }
    } finally {
      setBusy(false);
    }
  };

  useShortcuts({
    enter: () => (done ? onContinue?.() : CHOICE_TYPES.has(type) || type === "MATCHING" ? submit() : undefined),
    "1": () => (CHOICE_TYPES.has(type) && !feedback && options.length > 0 ? submit(0) : undefined),
    "2": () => (CHOICE_TYPES.has(type) && !feedback && options.length > 1 ? submit(1) : undefined),
    "3": () => (CHOICE_TYPES.has(type) && !feedback && options.length > 2 ? submit(2) : undefined),
    "4": () => (CHOICE_TYPES.has(type) && !feedback && options.length > 3 ? submit(3) : undefined),
    p: () => (d.audioText ? speak(String(d.audioText)) : exercise.headword ? speak(exercise.headword) : undefined),
  });

  const meta2 = EXERCISE_META[type];

  return (
    <div className="mx-auto w-full max-w-2xl">
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22 }}
        className="bg-card rounded-3xl border p-6 shadow-[0_1px_3px_rgb(0_0_0/0.04),0_8px_24px_-12px_rgb(0_0_0/0.08)] sm:p-8"
      >
        <div className="text-muted-foreground mb-4 flex items-center justify-between gap-2 text-[12.5px]">
          <span className="bg-muted rounded-full px-2.5 py-1 font-medium">{meta2.label}</span>
          {optional && <span>Optional</span>}
        </div>
        <h2 className="text-[17px] font-semibold tracking-tight text-balance">{exercise.instruction}</h2>

        {/* Prompts */}
        <div className="mt-4 space-y-3">
          {type === "MCQ_MEANING" && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="headword min-w-0 text-3xl font-medium wrap-anywhere sm:text-4xl">{String(d.word)}</span>
              {typeof d.ipa === "string" && <span className="font-ipa text-muted-foreground">{d.ipa}</span>}
              <AudioButton text={String(d.word)} />
            </div>
          )}
          {type === "MCQ_WORD" && (
            <p className="text-xl font-medium" lang="vi">
              {String(d.meaningVi)}
            </p>
          )}
          {type === "MCQ_DEFINITION" && <p className="text-lg leading-relaxed">{String(d.definitionEn)}</p>}
          {type === "SYNONYM_CHOICE" && <p className="bg-muted/60 rounded-xl px-4 py-3 text-[15px] leading-relaxed">“{String(d.cue)}”</p>}
          {type === "READING" && (
            <div className="space-y-3">
              <div className="bg-muted/50 rounded-xl px-4 py-3.5 text-[15.5px] leading-relaxed">
                {String(d.passage)}
                <AudioButton text={String(d.passage)} label="Read passage aloud" className="ml-1 align-middle" />
              </div>
              <p className="font-medium">{String(d.question)}</p>
            </div>
          )}
          {BLANK_TYPES.has(type) && (
            <div className="space-y-2">
              {typeof d.context === "string" && (
                <div className="text-muted-foreground text-[12px] font-medium tracking-wide uppercase">
                  {String(d.kind ?? "")} · {d.context}
                </div>
              )}
              <p className={cn("text-[17px] leading-loose", d.dialogue === true && "bg-muted/50 rounded-2xl rounded-tl-sm px-4 py-2")}>
                {d.dialogue === true && <span className="text-muted-foreground mr-1.5 text-[13px] font-medium">You:</span>}
                {String(d.sentence)
                  .split("_____")
                  .map((part, i, arr) => (
                    <span key={i}>
                      {part}
                      {i < arr.length - 1 && (
                        <Input
                          ref={i === 0 ? (el) => void (firstInput.current = el) : undefined}
                          value={blanks[i] ?? ""}
                          disabled={locked}
                          onChange={(e) => setBlanks((b) => b.map((v, j) => (j === i ? e.target.value : v)))}
                          onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), submit())}
                          aria-label={`Blank ${i + 1}`}
                          autoComplete="off"
                          autoCapitalize="off"
                          spellCheck={false}
                          className="mx-1 inline-flex h-8 w-36 align-baseline text-[16px]"
                        />
                      )}
                    </span>
                  ))}
              </p>
              <p className="text-muted-foreground text-[14px]" lang="vi">
                {String(d.translationVi ?? "")}
              </p>
            </div>
          )}
          {type === "RECALL_WORD" && (
            <div className="space-y-2">
              <p className="text-xl font-medium" lang="vi">
                {String(d.meaningVi)}
              </p>
              {typeof d.cloze === "string" && <p className="bg-muted/50 rounded-xl px-4 py-2.5 text-[15px]">{d.cloze}</p>}
              {typeof d.contextVi === "string" && (
                <p className="text-muted-foreground text-[14px]" lang="vi">
                  {d.contextVi}
                </p>
              )}
            </div>
          )}
          {type === "COLLOCATION" && (
            <div className="space-y-2">
              <p className="text-2xl font-medium tracking-tight">{String(d.cloze)}</p>
              <p className="text-muted-foreground text-[14.5px]" lang="vi">
                {String(d.meaningVi)}
              </p>
            </div>
          )}
          {type === "DICTATION" && (
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" onClick={() => speak(String(d.audioText))}>
                <Volume2 /> Play
              </Button>
              <Button type="button" variant="ghost" onClick={() => speak(String(d.audioText), { rate: 0.7 })}>
                <Snail /> Slower
              </Button>
            </div>
          )}
          {type === "ERROR_CORRECTION" && <p className="bg-status-weak/8 rounded-xl px-4 py-3 text-[15.5px]">{String(d.incorrect)}</p>}
          {type === "TRANSLATE_VI_EN" && (
            <p className="bg-muted/50 rounded-xl px-4 py-3 text-[16px] leading-relaxed" lang="vi">
              {String(d.vi)}
            </p>
          )}
          {type === "TRANSLATE_EN_VI" && (
            <p className="bg-muted/50 rounded-xl px-4 py-3 text-[16px] leading-relaxed">
              <Highlighted text={String(d.en)} highlights={(d.highlights as string[]) ?? []} />
              <AudioButton text={String(d.en)} className="ml-1 align-middle" />
            </p>
          )}
          {type === "SENTENCE_BUILD" && (
            <div className="bg-muted/50 rounded-xl px-4 py-3 text-[14.5px]">
              <span className="headword text-xl font-medium">{String(d.word)}</span>{" "}
              <span className="text-muted-foreground" lang="vi">
                — {String(d.meaningVi)}
              </span>
              {Array.isArray(d.collocations) && d.collocations.length > 0 && (
                <p className="text-muted-foreground mt-1 text-[13px]">Try: {(d.collocations as string[]).join(" · ")}</p>
              )}
            </div>
          )}
          {type === "WORKPLACE_SIM" && <p className="bg-muted/50 rounded-xl px-4 py-3 text-[15px] leading-relaxed">{String(d.scenario)}</p>}
          {type === "IELTS_SPEAKING" && (
            <p className="bg-muted/50 rounded-xl px-4 py-3 text-[15px] leading-relaxed">{String(d.question)}</p>
          )}
          {type === "IELTS_WRITING" && <p className="bg-muted/50 rounded-xl px-4 py-3 text-[15px] leading-relaxed">{String(d.prompt)}</p>}
          {type === "SPEAK_REPEAT" && (
            <div className="bg-muted/50 rounded-xl px-4 py-3">
              <p className="text-[17px] leading-relaxed">
                <Highlighted text={String(d.sentence)} highlights={(d.highlights as string[]) ?? []} />
                <AudioButton text={String(d.sentence)} className="ml-1 align-middle" />
              </p>
              <p className="text-muted-foreground mt-1 text-[13.5px]" lang="vi">
                {String(d.translationVi ?? "")}
              </p>
            </div>
          )}
        </div>

        {/* Answer inputs */}
        <div className="mt-5">
          {CHOICE_TYPES.has(type) && (
            <div className="grid gap-2" role="radiogroup" aria-label="Options">
              {options.map((o, i) => {
                const correctIndex = feedback?.correctIndex;
                const state = feedback
                  ? i === correctIndex
                    ? "correct"
                    : i === choice
                      ? "wrong"
                      : "idle"
                  : choice === i
                    ? "selected"
                    : "idle";
                return (
                  <button
                    key={i}
                    type="button"
                    role="radio"
                    aria-checked={choice === i}
                    disabled={locked || busy}
                    onClick={() => {
                      setChoice(i);
                      void submit(i);
                    }}
                    className={cn(
                      "focus-visible:ring-ring flex w-full items-start gap-3 rounded-xl border px-4 py-3 text-left text-[15px] transition-colors focus-visible:ring-2 focus-visible:outline-none",
                      state === "idle" && "hover:border-primary/40 hover:bg-accent/60",
                      state === "selected" && "border-primary bg-accent",
                      state === "correct" && "border-success/50 bg-success/10",
                      state === "wrong" && "border-status-weak/50 bg-status-weak/10",
                    )}
                  >
                    <Kbd className="mt-0.5 shrink-0">{i + 1}</Kbd>
                    <span className="min-w-0 flex-1" lang={type === "MCQ_MEANING" ? "vi" : "en"}>
                      {o}
                    </span>
                    {state === "correct" && <Check className="text-success size-4 shrink-0" />}
                    {state === "wrong" && <X className="text-status-weak size-4 shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}

          {type === "MATCHING" && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                {(d.left as string[]).map((l, i) => {
                  const flags = (feedback?.details as { flags?: boolean[] } | undefined)?.flags;
                  return (
                    <button
                      key={i}
                      type="button"
                      disabled={locked}
                      onClick={() => setActiveLeft(i)}
                      className={cn(
                        "flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left text-[14.5px] font-medium wrap-anywhere",
                        activeLeft === i && "border-primary bg-accent",
                        flags && (flags[i] ? "border-success/50 bg-success/10" : "border-status-weak/50 bg-status-weak/10"),
                      )}
                    >
                      {l}
                      {pairs[i] !== null && (
                        <span className="bg-muted tabular ml-2 rounded-md px-1.5 text-[11px]">{(pairs[i] ?? 0) + 1}</span>
                      )}
                    </button>
                  );
                })}
              </div>
              <div className="space-y-2">
                {(d.right as string[]).map((r, j) => {
                  const used = pairs.indexOf(j);
                  return (
                    <button
                      key={j}
                      type="button"
                      disabled={locked || activeLeft === null}
                      onClick={() => {
                        if (activeLeft === null) return;
                        setPairs((p) => p.map((v, k) => (k === activeLeft ? j : v === j ? null : v)));
                        setActiveLeft(null);
                      }}
                      className={cn(
                        "flex w-full items-start gap-2 rounded-xl border px-3 py-2.5 text-left text-[14px]",
                        used >= 0 && "bg-muted/70",
                        activeLeft !== null && "hover:border-primary/40",
                      )}
                      lang="vi"
                    >
                      <span className="bg-muted tabular rounded-md px-1.5 text-[11px]">{j + 1}</span>
                      <span className="min-w-0 flex-1 wrap-anywhere">{r}</span>
                      {used >= 0 && (
                        <span className="text-muted-foreground hidden text-[11px] sm:inline">← {(d.left as string[])[used]}</span>
                      )}
                    </button>
                  );
                })}
              </div>
              {feedback?.pairs && !feedback.correct && (
                <div className="bg-muted/50 col-span-2 rounded-xl px-3 py-2 text-[13px]">
                  {(d.left as string[]).map((l, i) => (
                    <div key={i}>
                      {l} → {(d.right as string[])[feedback.pairs![i]!]}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {["RECALL_WORD", "COLLOCATION", "DICTATION", "ERROR_CORRECTION"].includes(type) && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              <Input
                ref={(el) => void (firstInput.current = el)}
                value={text}
                disabled={locked}
                onChange={(e) => setText(e.target.value)}
                placeholder={
                  type === "ERROR_CORRECTION"
                    ? "Rewrite the sentence correctly"
                    : type === "DICTATION"
                      ? "Type what you hear"
                      : "Type your answer"
                }
                aria-label="Your answer"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                className="h-11 text-[16px]"
              />
              {/* Recall through speech: say the word instead of typing it (no expected text: it would reveal the answer). */}
              {(type === "RECALL_WORD" || type === "COLLOCATION") && !locked && (
                <div className="mt-2">
                  <SpeechInput onText={(t) => setText(t.replace(/[.!?,]+$/, "").trim())} />
                </div>
              )}
            </form>
          )}

          {subjective && (
            <div className="space-y-3">
              <Textarea
                ref={(el) => void (firstInput.current = el)}
                value={text}
                disabled={locked}
                onChange={(e) => setText(e.target.value)}
                rows={type === "IELTS_WRITING" || type === "IELTS_SPEAKING" ? 5 : 3}
                placeholder={
                  type === "TRANSLATE_EN_VI"
                    ? "Viết bản dịch tiếng Việt…"
                    : type === "SPEAK_REPEAT"
                      ? "Press Speak and read the sentence aloud, or type it"
                      : "Write your answer in English…"
                }
                aria-label="Your answer"
                className="text-[15.5px]"
                lang={type === "TRANSLATE_EN_VI" ? "vi" : "en"}
              />
              {(type === "IELTS_SPEAKING" || type === "SPEAK_REPEAT" || type === "WORKPLACE_SIM") && !locked && (
                <SpeechInput onText={setText} expected={type === "SPEAK_REPEAT" ? String(d.sentence) : undefined} />
              )}
            </div>
          )}
        </div>

        {exercise.hint && prefs.showHints && !locked && (
          <button
            type="button"
            onClick={() => setHintUsed(true)}
            disabled={hintUsed}
            className="text-muted-foreground hover:text-foreground mt-3 inline-flex items-center gap-1 text-[13px]"
          >
            <Lightbulb className="size-3.5" /> {hintUsed ? <span className="font-mono tracking-wider">{exercise.hint}</span> : "Show hint"}
          </button>
        )}

        {feedback && !subjective && <FeedbackPanel feedback={feedback} exercise={exercise} />}

        {feedback && subjective && (
          <div className="mt-5 space-y-3">
            <div className="bg-muted/40 rounded-2xl border px-4 py-3.5">
              <div className="text-muted-foreground text-[12.5px] font-medium">
                Model answer{(feedback.modelAnswers?.length ?? 0) > 1 ? "s" : ""}
              </div>
              {(feedback.modelAnswers ?? []).map((m, i) => (
                <p key={i} className="mt-1 text-[15px] leading-relaxed">
                  {m}
                </p>
              ))}
              {feedback.modelTranslation && (
                <p className="text-muted-foreground mt-1 text-[13.5px]" lang="vi">
                  {feedback.modelTranslation}
                </p>
              )}
              <p className="text-muted-foreground mt-2 text-[12.5px]" lang="vi">
                Các câu trả lời khác vẫn có thể đúng — đây chỉ là đáp án tham khảo.
              </p>
            </div>
            {evaluation && <AiEvaluationView evaluation={evaluation} />}
            {past && !evaluation && feedback.correct !== null && (
              <p className="text-muted-foreground text-[13px]">
                You marked this: <span className="text-foreground font-medium">{feedback.correct ? "I got it right" : "Not quite"}</span>
              </p>
            )}
            {!assessed && (
              <div className="flex flex-wrap items-center gap-2">
                {onAiEvaluate && prefs.aiEnabled && type !== "SPEAK_REPEAT" && (
                  <Button onClick={aiEvaluate} disabled={busy}>
                    {busy ? <Loader2 className="animate-spin" /> : <Sparkles />} Evaluate with AI
                  </Button>
                )}
                <span className="text-muted-foreground text-[13px]">
                  {prefs.aiEnabled ? "or assess yourself:" : "Compare with the model answer:"}
                </span>
                <Button variant="outline" onClick={() => selfAssess(true)} disabled={busy}>
                  <ThumbsUp /> I got it right
                </Button>
                <Button variant="outline" onClick={() => selfAssess(false)} disabled={busy}>
                  <ThumbsDown /> Not quite
                </Button>
              </div>
            )}
          </div>
        )}
        {past && !feedback && <p className="text-muted-foreground mt-4 text-[13px]">You skipped this exercise.</p>}
      </motion.div>

      {!past && (
        <div className="from-background via-background to-background/0 sticky bottom-0 mt-4 flex items-center gap-2 bg-gradient-to-t pt-3 pb-[max(env(safe-area-inset-bottom),12px)]">
          {optional && !done && onSkip && (
            <Button variant="ghost" size="lg" onClick={onSkip}>
              <SkipForward /> Skip
            </Button>
          )}
          {done ? (
            <Button size="lg" className="h-12 flex-1 text-[15px]" onClick={onContinue} autoFocus>
              Continue <ArrowRight /> <Kbd className="ml-1 hidden sm:inline-flex">Enter</Kbd>
            </Button>
          ) : !feedback && !CHOICE_TYPES.has(type) ? (
            <Button size="lg" className="h-12 flex-1 text-[15px]" onClick={() => submit()} disabled={!canSubmit || busy}>
              {busy ? <Loader2 className="animate-spin" /> : <Check />} {subjective ? "Submit answer" : "Check"}
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}
