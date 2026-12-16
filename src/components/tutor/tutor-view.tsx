"use client";

import { useRouter } from "next/navigation";
import {
  Bot,
  BookPlus,
  ListChecks,
  ListPlus,
  Quote,
  Loader2,
  MessageSquarePlus,
  NotebookPen,
  Plus,
  Search,
  Send,
  Settings,
  Trash2,
  User,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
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
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState } from "@/components/common/page";
import { AI_NOT_ALLOWED_MESSAGE } from "@/lib/ai-access";
import { usePreferences } from "@/components/preferences";
import { api, errorMessage } from "@/lib/client/api";

interface Conversation {
  id: string;
  title: string;
  updatedAt: string;
  _count: { messages: number };
}
interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  task: string | null;
  createdAt: string;
  structured?: TutorStructured | null;
}
type TutorStructured =
  | { kind: "generated"; term: string; headword: string; complete: boolean; missing: string[] }
  | {
      kind: "evaluation";
      target: string;
      vocabularyId: string | null;
      evaluation: { correctedSentence: string; originalSentence: string };
    };
interface SavedQuiz {
  id: string;
  title: string;
  createdAt: string;
  questions: QuizQuestion[];
}
interface VocabRef {
  id: string;
  headword: string;
}
interface QuizQuestion {
  id: string;
  targetWord: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanationVi: string;
}

function Markdown({ text }: { text: string }) {
  return (
    <div className="prose-tutor text-[14.5px] leading-relaxed">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: (p) => <h3 className="mt-3 mb-1.5 text-[16px] font-semibold" {...p} />,
          h2: (p) => <h3 className="mt-3 mb-1.5 text-[15.5px] font-semibold" {...p} />,
          h3: (p) => <h4 className="mt-3 mb-1 text-[15px] font-semibold" {...p} />,
          p: (p) => <p className="my-1.5" {...p} />,
          ul: (p) => <ul className="marker:text-primary my-1.5 list-disc space-y-1 pl-5" {...p} />,
          ol: (p) => <ol className="my-1.5 list-decimal space-y-1 pl-5" {...p} />,
          strong: (p) => <strong className="text-foreground font-semibold" {...p} />,
          code: (p) => <code className="bg-muted rounded px-1 py-0.5 font-mono text-[13px]" {...p} />,
          table: (p) => (
            <div className="my-2 overflow-x-auto rounded-lg border">
              <table className="w-full text-[13px]" {...p} />
            </div>
          ),
          th: (p) => <th className="bg-muted border-b px-2.5 py-1.5 text-left font-medium" {...p} />,
          td: (p) => <td className="border-b px-2.5 py-1.5 align-top" {...p} />,
          a: (p) => <a className="text-primary underline-offset-4 hover:underline" target="_blank" rel="noreferrer" {...p} />,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

function VocabPicker({ value, onChange }: { value: VocabRef[]; onChange: (v: VocabRef[]) => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<VocabRef[]>([]);
  useEffect(() => {
    if (!q.trim()) return;
    const t = setTimeout(async () => {
      try {
        const r = await api<{ items: VocabRef[] }>(`/api/vocabulary?q=${encodeURIComponent(q)}&pageSize=8`);
        setResults(r.items.map((i) => ({ id: i.id, headword: i.headword })));
      } catch {
        setResults([]);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {value.map((v) => (
        <span
          key={v.id}
          className="bg-accent text-accent-foreground inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[12.5px]"
        >
          {v.headword}
          <button aria-label={`Remove ${v.headword}`} onClick={() => onChange(value.filter((x) => x.id !== v.id))}>
            <X className="size-3" />
          </button>
        </span>
      ))}
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="xs">
            <Plus /> Vocabulary context
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-72" align="start">
          <div className="relative">
            <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
            <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your library" className="h-8 pl-8" />
          </div>
          <ul className="mt-2 max-h-56 overflow-y-auto">
            {results.map((r) => (
              <li key={r.id}>
                <button
                  className="hover:bg-muted w-full rounded-md px-2 py-1.5 text-left text-[13.5px]"
                  onClick={() => {
                    if (!value.some((v) => v.id === r.id) && value.length < 5) onChange([...value, r]);
                  }}
                >
                  {r.headword}
                </button>
              </li>
            ))}
            {q && results.length === 0 && <li className="text-muted-foreground px-2 py-1.5 text-[12.5px]">No matches</li>}
          </ul>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function QuizView({ questions, title = "Quiz from this conversation" }: { questions: QuizQuestion[]; title?: string }) {
  const [answers, setAnswers] = useState<Record<string, number>>({});
  return (
    <div className="bg-card space-y-3 rounded-2xl border p-4">
      <div className="flex items-center gap-2 font-semibold">
        <ListChecks className="text-primary size-4" /> {title}
      </div>
      {questions.map((q, qi) => (
        <div key={q.id}>
          <p className="text-[14px] font-medium">
            {qi + 1}. {q.question}
          </p>
          <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
            {q.options.map((o, oi) => {
              const chosen = answers[q.id];
              const state =
                chosen === undefined
                  ? ""
                  : oi === q.correctIndex
                    ? "border-success/50 bg-success/10"
                    : oi === chosen
                      ? "border-status-weak/50 bg-status-weak/10"
                      : "";
              return (
                <button
                  key={oi}
                  disabled={chosen !== undefined}
                  className={cn("rounded-lg border px-3 py-1.5 text-left text-[13.5px]", state)}
                  onClick={() => setAnswers((a) => ({ ...a, [q.id]: oi }))}
                >
                  {o}
                </button>
              );
            })}
          </div>
          {answers[q.id] !== undefined && (
            <p className="text-muted-foreground mt-1 text-[12.5px]" lang="vi">
              {q.explanationVi}
            </p>
          )}
        </div>
      ))}
      <p className="text-muted-foreground text-[11.5px]">Saved: reopen it any time from “Saved quizzes”, without another AI request.</p>
    </div>
  );
}

type SaveMode = "notes" | "example" | "word";

const SAVE_COPY: Record<SaveMode, { title: string; description: string; action: string }> = {
  notes: {
    title: "Save explanation to a word's notes",
    description: "The text is appended to the personal notes of the word you choose. Edit it first if you like.",
    action: "Save to notes",
  },
  example: {
    title: "Save as a personal example",
    description: "Pick the word, check the sentence and add a natural Vietnamese translation. The word must appear in the sentence.",
    action: "Save example",
  },
  word: {
    title: "Add a word or phrase to your library",
    description:
      "The complete entry is generated with AI (cached when you generated it here before). You can review and edit it in the library.",
    action: "Add to library",
  },
};

/** Tutor direct actions that need a target word and editable text: save explanation, save example, add word. */
function SaveDialog({
  mode,
  initialText,
  context,
  onClose,
  onSavedWord,
}: {
  mode: SaveMode;
  initialText: string;
  context: VocabRef[];
  onClose: () => void;
  onSavedWord: (id: string) => void;
}) {
  const [targets, setTargets] = useState<VocabRef[]>(context.slice(0, 1));
  const [text, setText] = useState(initialText);
  const [vi, setVi] = useState("");
  const [saving, setSaving] = useState(false);
  const copy = SAVE_COPY[mode];
  const target = targets[targets.length - 1];

  const save = async () => {
    setSaving(true);
    try {
      if (mode === "word") {
        const r = await api<{ id: string }>("/api/vocabulary/quick-add", { method: "POST", body: { headword: text.trim(), useAi: true } });
        toast.success(`Added “${text.trim()}” to your library`);
        onSavedWord(r.id);
      } else if (!target) {
        toast.info("Choose the word first.");
        return;
      } else if (mode === "notes") {
        const r = await api<{ view: { personalNotes: string | null } }>(`/api/vocabulary/${target.id}`);
        const stamp = new Date().toISOString().slice(0, 10);
        const notes = [r.view.personalNotes, `— Tutor (${stamp}):\n${text.trim()}`].filter(Boolean).join("\n\n");
        await api(`/api/vocabulary/${target.id}/actions`, { method: "POST", body: { action: "notes", value: notes.slice(0, 5000) } });
        toast.success(`Saved to the notes of “${target.headword}”`);
      } else {
        await api("/api/tutor/examples", { method: "POST", body: { vocabularyId: target.id, en: text.trim(), vi: vi.trim() } });
        toast.success(`Example saved to “${target.headword}”`);
      }
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const valid =
    mode === "word" ? text.trim().length > 0 : !!target && text.trim().length > 0 && (mode !== "example" || vi.trim().length > 0);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {mode !== "word" && (
            <div className="space-y-1.5">
              <span className="text-[13px] font-medium">Word</span>
              <VocabPicker value={target ? [target] : []} onChange={(v) => setTargets(v.slice(-1))} />
              {context.length > 1 && (
                <div className="flex flex-wrap gap-1">
                  {context.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setTargets([c])}
                      className={cn("rounded-full border px-2.5 py-0.5 text-[12px]", target?.id === c.id && "border-primary bg-primary/10")}
                    >
                      {c.headword}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <label className="block space-y-1.5">
            <span className="text-[13px] font-medium">
              {mode === "word" ? "Word or phrase" : mode === "example" ? "English sentence" : "Text"}
            </span>
            {mode === "word" ? (
              <Input value={text} onChange={(e) => setText(e.target.value)} maxLength={120} autoFocus />
            ) : (
              <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={mode === "example" ? 2 : 8} />
            )}
          </label>
          {mode === "example" && (
            <label className="block space-y-1.5">
              <span className="text-[13px] font-medium">Vietnamese translation</span>
              <Textarea value={vi} onChange={(e) => setVi(e.target.value)} rows={2} lang="vi" />
            </label>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!valid || saving}>
            {saving && <Loader2 className="animate-spin" />} {copy.action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** First English sentence of a reply, as a starting point for "Save example" (the learner edits it). */
function firstSentence(text: string): string {
  const plain = text.replace(/[*_`#>~]/g, "").replace(/\[(.*?)\]\(.*?\)/g, "$1");
  const m = plain.match(/[A-Z][^.!?\n]{8,}[.!?]/);
  return m?.[0]?.trim() ?? "";
}

export function TutorView({
  conversations: initialConversations,
  tasks,
  initial,
}: {
  conversations: Conversation[];
  tasks: { key: string; label: string }[];
  initial: { task: string; message: string; vocabulary: VocabRef[]; conversationId: string | null };
}) {
  const prefs = usePreferences();
  const router = useRouter();
  const [conversations, setConversations] = useState(initialConversations);
  const [conversationId, setConversationId] = useState<string | null>(initial.conversationId);
  const [messages, setMessages] = useState<Message[]>([]);
  const [task, setTask] = useState(initial.task);
  const [input, setInput] = useState(initial.message);
  const [vocab, setVocab] = useState<VocabRef[]>(initial.vocabulary);
  const [sending, setSending] = useState(false);
  const [quiz, setQuiz] = useState<{ title?: string; questions: QuizQuestion[] } | null>(null);
  const [saveDialog, setSaveDialog] = useState<{ mode: SaveMode; text: string } | null>(null);
  const [savedQuizzes, setSavedQuizzes] = useState<SavedQuiz[] | null>(null);

  const loadSavedQuizzes = async () => {
    try {
      setSavedQuizzes((await api<{ quizzes: SavedQuiz[] }>("/api/tutor/quizzes")).quizzes);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const [toDelete, setToDelete] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, sending]);

  const open = async (id: string) => {
    setConversationId(id);
    setQuiz(null);
    try {
      const c = await api<{ messages: Message[]; contextVocabulary: VocabRef[] }>(`/api/tutor/${id}`);
      setMessages(c.messages);
      setVocab(c.contextVocabulary);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load the conversation from the URL on mount
    if (initial.conversationId) void open(initial.conversationId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initial load only
  }, []);

  const send = async () => {
    const text = input.trim();
    if (!text || sending) return;
    setSending(true);
    const optimistic: Message = { id: `tmp-${Date.now()}`, role: "user", content: text, task, createdAt: new Date().toISOString() };
    setMessages((m) => [...m, optimistic]);
    setInput("");
    try {
      const r = await api<{ conversationId: string; userMessage: Message; assistantMessage: Message }>("/api/tutor", {
        method: "POST",
        body: { conversationId, message: text, task, vocabularyIds: vocab.map((v) => v.id) },
      });
      setConversationId(r.conversationId);
      setMessages((m) => [...m.filter((x) => x.id !== optimistic.id), r.userMessage, r.assistantMessage]);
      setTask("free");
      const list = await api<{ conversations: Conversation[] }>("/api/tutor");
      setConversations(list.conversations);
    } catch (e) {
      setMessages((m) => m.filter((x) => x.id !== optimistic.id));
      setInput(text);
      toast.error(errorMessage(e));
    } finally {
      setSending(false);
    }
  };

  if (!prefs.aiEnabled && prefs.aiReason === AI_NOT_ALLOWED_MESSAGE) {
    return (
      <EmptyState
        icon={Bot}
        title="AI Tutor is not available for your account"
        description={`${AI_NOT_ALLOWED_MESSAGE} Ask an administrator to grant it. Everything else in VocabFlow works without AI.`}
      />
    );
  }

  if (!prefs.aiEnabled) {
    return (
      <EmptyState
        icon={Bot}
        title="AI Tutor is not configured"
        description={`${prefs.aiReason ?? "AI is unavailable."} Everything else in VocabFlow works without AI. Add OPENAI_API_KEY and OPENAI_MODEL to .env, then restart.`}
        action={
          <Button asChild variant="outline" size="sm">
            <Link href="/settings#ai">
              <Settings /> AI settings
            </Link>
          </Button>
        }
      />
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
      <aside className="bg-card rounded-2xl border p-3 lg:sticky lg:top-6 lg:max-h-[calc(100dvh-160px)] lg:self-start lg:overflow-y-auto">
        <Button
          className="w-full justify-start"
          variant="outline"
          onClick={() => {
            setConversationId(null);
            setMessages([]);
            setQuiz(null);
          }}
        >
          <MessageSquarePlus /> New conversation
        </Button>
        <ul className="mt-3 space-y-0.5">
          {conversations.map((c) => (
            <li key={c.id} className="group flex items-center gap-1">
              <button
                onClick={() => open(c.id)}
                className={cn(
                  "hover:bg-muted min-w-0 flex-1 truncate rounded-lg px-2.5 py-2 text-left text-[13.5px]",
                  c.id === conversationId && "bg-muted font-medium",
                )}
              >
                {c.title}
              </button>
              <Button
                size="icon-xs"
                variant="ghost"
                className="opacity-0 group-hover:opacity-100 focus:opacity-100"
                aria-label={`Delete conversation ${c.title}`}
                onClick={() => setToDelete(c.id)}
              >
                <Trash2 />
              </Button>
            </li>
          ))}
          {conversations.length === 0 && <li className="text-muted-foreground px-2.5 py-2 text-[12.5px]">No conversations yet.</li>}
        </ul>
        <div className="mt-3 border-t pt-3">
          <Button variant="ghost" size="sm" className="w-full justify-start" onClick={loadSavedQuizzes}>
            <ListChecks /> Saved quizzes
          </Button>
          {savedQuizzes && (
            <ul className="mt-1 space-y-0.5">
              {savedQuizzes.map((q) => (
                <li key={q.id}>
                  <button
                    onClick={() => setQuiz({ title: q.title, questions: q.questions })}
                    className="hover:bg-muted w-full truncate rounded-lg px-2.5 py-1.5 text-left text-[13px]"
                  >
                    {q.title} <span className="text-muted-foreground">· {q.questions.length}</span>
                  </button>
                </li>
              ))}
              {savedQuizzes.length === 0 && (
                <li className="text-muted-foreground px-2.5 py-1.5 text-[12.5px]">
                  No saved quizzes yet. Use “Create a quiz” in a conversation.
                </li>
              )}
            </ul>
          )}
        </div>
      </aside>

      <div className="bg-card flex min-h-[60dvh] flex-col rounded-2xl border">
        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
          {messages.length === 0 && (
            <div className="mx-auto max-w-xl py-8 text-center">
              <Bot className="text-primary mx-auto size-9" />
              <h2 className="mt-3 text-lg font-semibold">What would you like to work on?</h2>
              <p className="text-muted-foreground mt-1 text-[13.5px]">
                Pick a task below, add words from your library as context, and write your question or text.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-1.5">
                {[
                  { t: "compare", q: "effective vs efficient" },
                  { t: "compare", q: "affect vs effect" },
                  { t: "rewrite", q: "hi team, deploy fail again because db migration, i fixing now, will update later" },
                  { t: "correct", q: "I am working in this company since 5 years and I responsible for backend." },
                  { t: "ieltsSpeaking", q: "Use my recent words" },
                ].map((s) => (
                  <button
                    key={s.q}
                    onClick={() => (setTask(s.t), setInput(s.q))}
                    className="hover:bg-muted rounded-full border px-3 py-1 text-[12.5px]"
                  >
                    {tasks.find((x) => x.key === s.t)?.label}: {s.q.length > 34 ? `${s.q.slice(0, 34)}…` : s.q}
                  </button>
                ))}
              </div>
            </div>
          )}
          {messages.map((m) => (
            <div key={m.id} className={cn("flex gap-3", m.role === "user" && "flex-row-reverse")}>
              <div
                className={cn(
                  "flex size-7 shrink-0 items-center justify-center rounded-full",
                  m.role === "user" ? "bg-muted" : "bg-primary/12",
                )}
              >
                {m.role === "user" ? <User className="size-4" /> : <Bot className="text-primary size-4" />}
              </div>
              <div
                className={cn(
                  "max-w-[85%] min-w-0 rounded-2xl px-4 py-2.5",
                  m.role === "user" ? "bg-primary text-primary-foreground" : "bg-muted/50",
                )}
              >
                {m.role === "user" ? <p className="text-[14.5px] whitespace-pre-wrap">{m.content}</p> : <Markdown text={m.content} />}
                {m.role === "assistant" && (
                  <div className="mt-2 flex flex-wrap gap-1 border-t pt-2">
                    {m.structured?.kind === "generated" && (
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() =>
                          setSaveDialog({ mode: "word", text: m.structured!.kind === "generated" ? m.structured!.headword : "" })
                        }
                      >
                        <BookPlus /> Add “{m.structured.headword}” to library
                      </Button>
                    )}
                    <Button size="xs" variant="ghost" onClick={() => setSaveDialog({ mode: "notes", text: m.content })}>
                      <NotebookPen /> Save explanation
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() =>
                        setSaveDialog({
                          mode: "example",
                          text:
                            m.structured?.kind === "evaluation"
                              ? m.structured.evaluation.correctedSentence || m.structured.evaluation.originalSentence
                              : firstSentence(m.content),
                        })
                      }
                    >
                      <Quote /> Save example
                    </Button>
                    {m.structured?.kind !== "generated" && (
                      <Button size="xs" variant="ghost" onClick={() => setSaveDialog({ mode: "word", text: "" })}>
                        <BookPlus /> Add word to library
                      </Button>
                    )}
                    {vocab.length > 0 && (
                      <Button size="xs" variant="ghost" onClick={() => router.push(`/practice?ids=${vocab.map((v) => v.id).join(",")}`)}>
                        <ListPlus /> Practise these words
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}
          {sending && (
            <div className="text-muted-foreground flex items-center gap-2 text-[13px]">
              <Loader2 className="size-4 animate-spin" /> Thinking…
            </div>
          )}
          {quiz && <QuizView questions={quiz.questions} title={quiz.title} />}
          <div ref={bottom} />
        </div>
        <div className="border-t p-3 sm:p-4">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <Select value={task} onValueChange={setTask}>
              <SelectTrigger size="sm" className="w-56" aria-label="Tutor task">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {tasks.map((t) => (
                  <SelectItem key={t.key} value={t.key}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <VocabPicker value={vocab} onChange={setVocab} />
            {conversationId && messages.length >= 2 && (
              <Button
                size="xs"
                variant="outline"
                className="ml-auto"
                onClick={async () => {
                  try {
                    const r = await api<{ questions: QuizQuestion[] }>(`/api/tutor/${conversationId}/quiz`, { method: "POST" });
                    setQuiz({ questions: r.questions });
                    setSavedQuizzes(null);
                  } catch (e) {
                    toast.error(errorMessage(e));
                  }
                }}
              >
                <ListChecks /> Create a quiz
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <Textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void send();
                }
              }}
              rows={2}
              placeholder="Ask in English or Vietnamese…  (⌘/Ctrl + Enter to send)"
              aria-label="Message to the tutor"
              className="min-h-[52px] resize-none"
            />
            <Button size="icon-lg" className="size-[52px]" onClick={send} disabled={sending || !input.trim()} aria-label="Send">
              {sending ? <Loader2 className="animate-spin" /> : <Send />}
            </Button>
          </div>
          <p className="text-muted-foreground mt-1.5 text-[11.5px]">
            Messages are sent to your configured AI provider. Feedback is formative — not an official IELTS score.
          </p>
        </div>
      </div>

      {saveDialog && (
        <SaveDialog
          mode={saveDialog.mode}
          initialText={saveDialog.text}
          context={vocab}
          onClose={() => setSaveDialog(null)}
          onSavedWord={(id) => router.push(`/library/${id}`)}
        />
      )}

      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this conversation?</AlertDialogTitle>
            <AlertDialogDescription>The messages are removed permanently. Saved notes and words are not affected.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive hover:bg-destructive/90 text-white"
              onClick={async () => {
                const id = toDelete!;
                try {
                  await api(`/api/tutor/${id}`, { method: "DELETE" });
                  setConversations((c) => c.filter((x) => x.id !== id));
                  if (conversationId === id) {
                    setConversationId(null);
                    setMessages([]);
                  }
                } catch (e) {
                  toast.error(errorMessage(e));
                }
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
