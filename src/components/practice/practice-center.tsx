"use client";

import { BookOpen, Briefcase, Ear, Flame, GraduationCap, Loader2, Mic, PenLine, Shuffle, Sparkles, Target } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Section } from "@/components/common/page";
import { usePreferences } from "@/components/preferences";
import { useStartSession } from "@/components/learn/start-session";
import { api, errorMessage, requestId } from "@/lib/client/api";
import { EXERCISE_META, EXERCISE_TYPES, type ExerciseType } from "@/lib/practice/types";
import { ROADMAP_CATEGORIES, ROADMAP_CATEGORY_DEFAULTS } from "@/lib/vocabulary/constants";

const PRESETS: {
  key: string;
  title: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  types: ExerciseType[];
}[] = [
  {
    key: "mixed",
    title: "Mixed recall",
    description: "Multiple choice, blanks, collocations, Vietnamese → English",
    icon: Shuffle,
    types: ["MCQ_WORD", "FILL_BLANK", "COLLOCATION", "RECALL_WORD", "MCQ_MEANING", "MATCHING"],
  },
  {
    key: "production",
    title: "Production focus",
    description: "Recall and use words yourself",
    icon: PenLine,
    types: ["RECALL_WORD", "FILL_BLANK", "ERROR_CORRECTION", "TRANSLATE_VI_EN", "SENTENCE_BUILD"],
  },
  {
    key: "context",
    title: "Context & nuance",
    description: "Natural sentences, daily conversation, synonyms, word family, reading",
    icon: BookOpen,
    types: ["CONTEXT_SELECTION", "SYNONYM_CHOICE", "WORD_FAMILY", "READING", "CONVERSATION"],
  },
  { key: "listening", title: "Listening & dictation", description: "Type what you hear (browser speech)", icon: Ear, types: ["DICTATION"] },
  {
    key: "speaking",
    title: "Speaking",
    description: "Read aloud and answer IELTS questions by voice",
    icon: Mic,
    types: ["SPEAK_REPEAT", "IELTS_SPEAKING"],
  },
  {
    key: "workplace",
    title: "Workplace simulation",
    description: "Realistic messages for meetings, Slack and email",
    icon: Briefcase,
    types: ["WORKPLACE_CLOZE", "WORKPLACE_SIM", "TRANSLATE_VI_EN"],
  },
  {
    key: "ielts",
    title: "IELTS practice",
    description: "Speaking and Writing Task 2 with your words",
    icon: GraduationCap,
    types: ["IELTS_CLOZE", "IELTS_SPEAKING", "IELTS_WRITING"],
  },
];

interface Reading {
  id: string;
  title: string;
  passage: string;
  passageVi: string;
  questions: { question: string; options: string[]; correctIndex: number; explanationVi: string }[];
  reused?: boolean;
}

function AiReading({ words }: { words: { id: string; headword: string }[] }) {
  const prefs = usePreferences();
  const [reading, setReading] = useState<Reading | null>(null);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [busy, setBusy] = useState(false);
  const [showVi, setShowVi] = useState(false);
  const [shownAt, setShownAt] = useState(0);
  if (!prefs.aiEnabled || words.length < 2) return null;

  // Answers are graded on the server from the stored passage and saved to exercise history (idempotent).
  const answer = (qi: number, oi: number) => {
    if (!reading) return;
    setAnswers((a) => ({ ...a, [qi]: oi }));
    void api("/api/ai/reading/answer", {
      method: "POST",
      body: {
        exerciseId: reading.id,
        questionIndex: qi,
        chosenIndex: oi,
        clientRequestId: requestId(),
        // eslint-disable-next-line react-hooks/purity -- event handler, not render
        responseMs: shownAt ? Math.min(3_600_000, Date.now() - shownAt) : undefined,
      },
    }).catch((e) => toast.error(errorMessage(e)));
  };
  return (
    <Section
      title="AI reading passage"
      description={`A short original passage using your recent words: ${words.map((w) => w.headword).join(", ")}. Generated once and reused.`}
    >
      {!reading ? (
        <Button
          variant="outline"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              setReading(await api<Reading>("/api/ai/reading", { method: "POST", body: { vocabularyIds: words.map((w) => w.id) } }));
              setShownAt(Date.now());
            } catch (e) {
              toast.error(errorMessage(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? <Loader2 className="animate-spin" /> : <Sparkles />} Generate reading
        </Button>
      ) : (
        <div className="space-y-4">
          <div>
            <h3 className="font-semibold">{reading.title}</h3>
            <p className="mt-2 text-[15px] leading-relaxed">{reading.passage}</p>
            <button className="text-primary mt-2 text-[13px] hover:underline" onClick={() => setShowVi((s) => !s)}>
              {showVi ? "Hide" : "Show"} Vietnamese translation
            </button>
            {showVi && (
              <p className="text-muted-foreground mt-1 text-[14px]" lang="vi">
                {reading.passageVi}
              </p>
            )}
          </div>
          {reading.questions.map((q, qi) => (
            <div key={qi}>
              <p className="text-[14.5px] font-medium">{q.question}</p>
              <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
                {q.options.map((o, oi) => {
                  const chosen = answers[qi];
                  const state = chosen === undefined ? "idle" : oi === q.correctIndex ? "correct" : oi === chosen ? "wrong" : "idle";
                  return (
                    <button
                      key={oi}
                      disabled={chosen !== undefined}
                      onClick={() => answer(qi, oi)}
                      className={cn(
                        "rounded-lg border px-3 py-2 text-left text-[14px]",
                        state === "correct" && "border-success/50 bg-success/10",
                        state === "wrong" && "border-status-weak/50 bg-status-weak/10",
                      )}
                    >
                      {o}
                    </button>
                  );
                })}
              </div>
              {answers[qi] !== undefined && (
                <p className="text-muted-foreground mt-1.5 text-[13px]" lang="vi">
                  {q.explanationVi}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

export function PracticeCenter({
  counts,
  selected,
  initialMode,
  recentLearned,
}: {
  counts: { learned: number; weak: number; favorites: number; ready: number };
  selected: { id: string; headword: string }[];
  initialMode: "weak" | null;
  recentLearned: { id: string; headword: string }[];
  typoTolerance: string;
}) {
  const { start, busy } = useStartSession();
  const [types, setTypes] = useState<ExerciseType[]>(PRESETS[0]!.types);
  const [source, setSource] = useState<string>(
    selected.length ? "selected" : initialMode === "weak" ? "weak" : counts.learned > 0 ? "recent" : "all",
  );
  const [count, setCount] = useState("10");
  const [category, setCategory] = useState<string>("any");

  const begin = (override?: { types?: ExerciseType[] }) =>
    start({
      type: "PRACTICE",
      types: override?.types ?? types,
      source,
      count: Number(count),
      vocabularyIds: source === "selected" ? selected.map((s) => s.id) : undefined,
      categoryKey: category === "any" ? null : category,
    });

  return (
    <div className="space-y-4">
      {counts.weak > 0 && (
        <div className="border-status-weak/30 bg-status-weak/6 flex flex-col gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center">
          <Flame className="text-status-weak size-6" />
          <div className="flex-1">
            <div className="font-semibold">
              {counts.weak} weak word{counts.weak === 1 ? "" : "s"} need attention
            </div>
            <div className="text-muted-foreground text-[13.5px]">
              Remedial practice revisits each word, then tests it with different question types.
            </div>
          </div>
          <Button disabled={busy} onClick={() => start({ type: "WEAK" })}>
            Practise weak words
          </Button>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {PRESETS.map((p) => (
          <button
            key={p.key}
            type="button"
            onClick={() => setTypes(p.types)}
            className={cn(
              "bg-card hover:border-primary/40 rounded-2xl border p-4 text-left transition-colors",
              p.types.join() === types.join() && "border-primary bg-accent/50 ring-primary/30 ring-1",
            )}
          >
            <p.icon className="text-primary size-5" />
            <div className="mt-2 text-[14.5px] font-semibold">{p.title}</div>
            <div className="text-muted-foreground mt-0.5 text-[12.5px]">{p.description}</div>
          </button>
        ))}
      </div>

      <Section title="Customise" description="Pick exercise types, which words to practise and how many questions.">
        <div className="space-y-4">
          <div>
            <Label className="text-[12.5px]">Exercise types</Label>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {EXERCISE_TYPES.map((t) => {
                const on = types.includes(t);
                return (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setTypes((cur) => (on ? cur.filter((x) => x !== t) : [...cur, t]))}
                    className={cn(
                      "rounded-full border px-2.5 py-1 text-[12.5px]",
                      on ? "border-primary bg-primary/10 text-primary font-medium" : "hover:bg-muted",
                    )}
                    title={EXERCISE_META[t].description}
                  >
                    {EXERCISE_META[t].label}
                    {!EXERCISE_META[t].objective && <span className="ml-1 opacity-60">✎</span>}
                  </button>
                );
              })}
            </div>
            <p className="text-muted-foreground mt-1.5 text-[11.5px]">
              ✎ open-ended: evaluated by AI when configured, otherwise compared with a model answer and self-assessed.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label className="text-[12.5px]">Words</Label>
              <Select value={source} onValueChange={setSource}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {selected.length > 0 && <SelectItem value="selected">Selected ({selected.map((s) => s.headword).join(", ")})</SelectItem>}
                  <SelectItem value="recent">Recently learned ({counts.learned})</SelectItem>
                  <SelectItem value="weak">Weak words ({counts.weak})</SelectItem>
                  <SelectItem value="due-soon">Due in the next 3 days</SelectItem>
                  <SelectItem value="favorites">Favorites ({counts.favorites})</SelectItem>
                  <SelectItem value="all">Any complete entry ({counts.ready})</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-[12.5px]">Category</Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="any">All categories</SelectItem>
                  {ROADMAP_CATEGORIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {ROADMAP_CATEGORY_DEFAULTS[c].name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-[12.5px]">Questions</Label>
              <Select value={count} onValueChange={setCount}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {["5", "10", "20", "30"].map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <Button size="lg" disabled={busy || types.length === 0} onClick={() => begin()}>
            {busy ? <Loader2 className="animate-spin" /> : <Target />} Start practice
          </Button>
        </div>
      </Section>

      <AiReading words={recentLearned} />
    </div>
  );
}
