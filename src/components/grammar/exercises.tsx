"use client";

import { ArrowRight, BookOpenText, Check, CircleCheck, CircleX, Loader2, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Section } from "@/components/common/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { useShortcuts } from "@/hooks/use-shortcuts";
import { api, errorMessage } from "@/lib/client/api";
import { formatDayKey } from "@/lib/format";
import { isRight, type GrammarAnswer } from "@/lib/grammar/progress";
import { GAP, type GrammarExercise, type GrammarLesson } from "@/lib/grammar/schema";

interface RoundResult {
  percent: number;
  passed: boolean;
  bestPercent: number;
  reviewOn: string;
}

function shuffled(n: number): number[] {
  const out = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

const rightAnswer = (e: GrammarExercise) => (e.type === "choice" ? e.options[e.answer]! : e.accepted[0]!);

/** The prompt with its blank drawn as a line, or filled with `fill`. */
function Prompt({ text, fill }: { text: string; fill?: string }) {
  const [before, after] = text.split(GAP);
  if (after === undefined) return <>{text}</>;
  return (
    <>
      {before}
      {fill ? (
        <mark className="mark-target">{fill}</mark>
      ) : (
        <span className="border-foreground/50 mx-0.5 inline-block w-16 border-b-2" aria-label="blank" />
      )}
      {after}
    </>
  );
}

/**
 * One round: every exercise once, with feedback after each answer. The first answer counts. The round is
 * mounted by a click (never server-rendered), so the options can be shuffled while rendering.
 */
export function GrammarExercises({
  lesson,
  following,
  onReadLesson,
  onRestart,
}: {
  lesson: GrammarLesson;
  following: { key: string; titleVi: string } | null;
  onReadLesson: () => void;
  onRestart: () => void;
}) {
  const router = useRouter();
  const { exercises } = lesson;
  const [optionOrder] = useState(() => exercises.map((e) => (e.type === "choice" ? shuffled(e.options.length) : [])));
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<(GrammarAnswer | null)[]>(() => exercises.map(() => null));
  const [typed, setTyped] = useState("");
  const [result, setResult] = useState<RoundResult | null>(null);
  const [saving, setSaving] = useState(false);
  const continueRef = useRef<HTMLButtonElement>(null);

  const exercise = exercises[index]!;
  const answer = answers[index] ?? null;
  const answered = answer !== null;
  const right = isRight(exercise, answer);
  const last = index === exercises.length - 1;

  // After the answer, the keyboard (and a screen reader) continues from the button below the feedback.
  useEffect(() => {
    if (!answered) return;
    // Scroll separately: focusing alone can leave the button under the phone's bottom navigation.
    continueRef.current?.focus({ preventScroll: true });
    continueRef.current?.scrollIntoView({ block: "nearest" });
  }, [answered, index]);

  const give = (value: GrammarAnswer) => {
    if (!answered) setAnswers((a) => a.map((x, i) => (i === index ? value : x)));
  };

  const finish = async () => {
    setSaving(true);
    try {
      setResult(await api<RoundResult>(`/api/grammar/${lesson.key}`, { method: "POST", body: { answers } }));
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const next = () => {
    if (!answered || saving) return;
    if (last) return void finish();
    setIndex(index + 1);
    setTyped("");
  };

  const pick = (position: number) => () => {
    const option = optionOrder[index]![position];
    if (result || exercise.type !== "choice" || answered || option === undefined) return false;
    give(option);
  };
  useShortcuts({ "1": pick(0), "2": pick(1), "3": pick(2), "4": pick(3) });

  if (result) {
    const wrong = exercises.filter((e, i) => !isRight(e, answers[i]));
    return (
      <div className="space-y-4">
        <Section>
          <div className="text-center" role="status">
            <div className="tabular text-4xl font-semibold">{result.percent}%</div>
            <h2 className="mt-1 text-lg font-semibold">{result.passed ? "Lesson passed" : "Not passed yet"}</h2>
            <p className="text-muted-foreground mt-1 text-[14px]">
              {exercises.length - wrong.length} of {exercises.length} correct (80% to pass). {result.passed ? "Next review" : "Comes back"}:{" "}
              {formatDayKey(result.reviewOn)}.
            </p>
          </div>
          <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-center">
            {result.passed && following && (
              <Button asChild size="lg">
                <Link href={`/grammar/${following.key}`}>
                  Next lesson <ArrowRight />
                </Link>
              </Button>
            )}
            <Button size="lg" variant={result.passed ? "outline" : "default"} onClick={onRestart}>
              <RotateCcw /> Try again
            </Button>
            <Button size="lg" variant="outline" onClick={onReadLesson}>
              <BookOpenText /> Read the lesson
            </Button>
            {(!result.passed || !following) && (
              <Button asChild size="lg" variant="outline">
                <Link href="/grammar">All lessons</Link>
              </Button>
            )}
          </div>
        </Section>
        {wrong.length > 0 && (
          <Section title="Xem lại câu sai">
            <ul className="space-y-4">
              {wrong.map((e) => (
                <li key={e.prompt + rightAnswer(e)} className="text-[14.5px]">
                  {e.prompt.includes(GAP) ? (
                    <p>
                      <Prompt text={e.prompt} fill={rightAnswer(e)} />
                    </p>
                  ) : (
                    <>
                      <p className="text-muted-foreground">
                        {e.taskVi} {e.prompt}
                      </p>
                      <p>{rightAnswer(e)}</p>
                    </>
                  )}
                  <p className="text-muted-foreground mt-0.5 text-[13.5px]">{e.explanationVi}</p>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Progress value={((index + (answered ? 1 : 0)) / exercises.length) * 100} className="h-2" />
        <span className="text-muted-foreground tabular shrink-0 text-[13px]">
          {index + 1}/{exercises.length}
        </span>
      </div>
      <Section>
        <p className="text-muted-foreground text-[13px]">{exercise.taskVi ?? "Điền vào chỗ trống."}</p>
        <p className="mt-1.5 text-[17px] leading-relaxed font-medium">
          <Prompt text={exercise.prompt} fill={answered ? rightAnswer(exercise) : undefined} />
        </p>

        {exercise.type === "choice" ? (
          <div className="mt-4 grid gap-2" role="group" aria-label="Options">
            {optionOrder[index]!.map((option, position) => {
              const correct = option === exercise.answer;
              const chosen = option === answer;
              return (
                <button
                  key={option}
                  type="button"
                  onClick={() => give(option)}
                  disabled={answered}
                  aria-pressed={chosen}
                  className={cn(
                    "focus-visible:ring-ring flex min-h-11 items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left text-[15px] transition-colors focus-visible:ring-2 focus-visible:outline-none",
                    !answered && "hover:bg-muted/70",
                    answered && correct && "border-success bg-success/10",
                    answered && chosen && !correct && "border-destructive bg-destructive/10",
                    answered && !chosen && !correct && "opacity-60",
                  )}
                >
                  <span className="text-muted-foreground tabular w-4 shrink-0 text-[13px]">{position + 1}</span>
                  <span className="min-w-0 flex-1">{exercise.options[option]}</span>
                  {answered && correct && <CircleCheck className="text-success size-4 shrink-0" aria-label="Correct answer" />}
                  {answered && chosen && !correct && <CircleX className="text-destructive size-4 shrink-0" aria-label="Your answer" />}
                </button>
              );
            })}
          </div>
        ) : (
          <form
            className="mt-4 flex flex-col gap-2 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (typed.trim()) give(typed.trim());
            }}
          >
            <Input
              key={index}
              autoFocus
              value={answered ? String(answer) : typed}
              onChange={(e) => setTyped(e.target.value)}
              readOnly={answered}
              maxLength={200}
              placeholder={exercise.cue}
              aria-label={`Your answer (${exercise.cue})`}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className={cn("h-11 text-[16px]", answered && (right ? "border-success" : "border-destructive"))}
            />
            {!answered && (
              <Button type="submit" size="lg" className="h-11" disabled={!typed.trim()}>
                <Check /> Check
              </Button>
            )}
          </form>
        )}
        {exercise.type === "gap" && <p className="text-muted-foreground mt-2 text-[13px]">Gợi ý: {exercise.cue}</p>}

        {answered && (
          <div className={cn("mt-4 rounded-xl px-3.5 py-3", right ? "bg-success/10" : "bg-destructive/10")} role="status">
            <p className="text-[14.5px] font-semibold">{right ? "Đúng" : `Chưa đúng. Đáp án: ${rightAnswer(exercise)}`}</p>
            <p className="mt-1 text-[14px]">{exercise.explanationVi}</p>
          </div>
        )}
      </Section>
      {answered ? (
        <Button ref={continueRef} size="lg" className="h-12 w-full scroll-mb-28 md:scroll-mb-6" onClick={next} disabled={saving}>
          {saving ? <Loader2 className="animate-spin" /> : null} {last ? "See the result" : "Continue"} <ArrowRight />
        </Button>
      ) : (
        <Button variant="ghost" className="w-full" onClick={onReadLesson}>
          <BookOpenText /> Stop and read the lesson
        </Button>
      )}
    </div>
  );
}
