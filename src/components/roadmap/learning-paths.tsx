"use client";

import { ArrowDown, ArrowUp, Check, CircleDashed, Loader2, Pencil, Play, Plus, Route, Star, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { EmptyState, Section } from "@/components/common/page";
import { useStartSession } from "@/components/learn/start-session";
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
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, errorMessage } from "@/lib/client/api";
import type { LearningPathStep } from "@/lib/settings-schema";
import type { LearningPathProgress, PathStepProgress } from "@/server/roadmap/path-progress";

export interface TopicOption {
  name: string;
  categoryKey: string;
  categoryName: string;
  total: number;
}

const MAX_STEPS = 40;
const SESSION_SIZE = 5;

function StepStatusIcon({ step, next }: { step: PathStepProgress; next: boolean }) {
  if (step.status === "complete") return <Check className="text-success size-3.5" aria-label="Complete" />;
  if (next) return <Play className="text-primary size-3.5" aria-label="Next step" />;
  return <CircleDashed className="text-muted-foreground size-3.5" aria-label={step.status === "available" ? "Not started" : "Waiting"} />;
}

function stepHint(step: PathStepProgress): string {
  if (step.status === "empty") return "no entries";
  if (step.status === "waiting") return "no READY words left to learn";
  if (step.status === "complete") return "complete";
  return `${step.available} ready`;
}

function PathEditor({
  open,
  onOpenChange,
  path,
  topics,
  categories,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  path: LearningPathProgress | null;
  topics: TopicOption[];
  categories: { key: string; name: string }[];
}) {
  const router = useRouter();
  const nameId = useId();
  const [name, setName] = useState(path?.name ?? "");
  const [steps, setSteps] = useState<LearningPathStep[]>(path?.steps.map(({ type, value }) => ({ type, value })) ?? []);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);

  const catName = (key: string) => categories.find((c) => c.key === key)?.name ?? key;
  const label = (s: LearningPathStep) => (s.type === "category" ? `${catName(s.value)} (whole category)` : s.value);
  const has = (s: LearningPathStep) => steps.some((x) => x.type === s.type && x.value === s.value);
  const grouped = useMemo(() => {
    const seen = new Set<string>();
    const out = new Map<string, TopicOption[]>();
    for (const t of topics) {
      if (seen.has(t.name)) continue;
      seen.add(t.name);
      out.set(t.categoryName, [...(out.get(t.categoryName) ?? []), t]);
    }
    return [...out.entries()].map(([group, items]) => ({ group, items: items.sort((a, b) => a.name.localeCompare(b.name)) }));
  }, [topics]);

  const add = () => {
    const [type, ...rest] = pick.split(":");
    const step = { type: type === "category" ? "category" : "topic", value: rest.join(":") } as const;
    if (!step.value || has(step) || steps.length >= MAX_STEPS) return;
    setSteps((s) => [...s, step]);
    setPick("");
  };
  const move = (i: number, d: -1 | 1) =>
    setSteps((s) => {
      const next = [...s];
      const j = i + d;
      if (j < 0 || j >= next.length) return s;
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });

  const save = async () => {
    setBusy(true);
    try {
      const body = { name: name.trim(), steps };
      if (path) await api(`/api/roadmap/paths/${path.id}`, { method: "PATCH", body });
      else await api("/api/roadmap/paths", { method: "POST", body });
      toast.success(path ? "Learning path updated" : "Learning path created");
      onOpenChange(false);
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const valid = name.trim().length > 0 && name.trim().length <= 60 && steps.length > 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{path ? "Edit learning path" : "New learning path"}</DialogTitle>
          <DialogDescription>
            Pick topics (or whole categories) in the order you want to learn them. &ldquo;Continue path&rdquo; always starts the first step
            that still has words to learn.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor={nameId} className="text-[13px] font-medium">
              Name
            </label>
            <Input
              id={nameId}
              value={name}
              maxLength={60}
              placeholder="e.g. Incident communication first"
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <div className="text-[13px] font-medium">Steps</div>
            {steps.length === 0 ? (
              <p className="text-muted-foreground rounded-lg border border-dashed px-3 py-4 text-center text-[13px]">
                No steps yet — add a topic below.
              </p>
            ) : (
              <ol className="divide-y rounded-lg border">
                {steps.map((s, i) => (
                  <li key={`${s.type}:${s.value}`} className="flex items-center gap-2 px-2.5 py-1.5 text-[13.5px]">
                    <span className="text-muted-foreground tabular w-5 shrink-0 text-right text-[12px]">{i + 1}.</span>
                    <span className="min-w-0 flex-1 truncate">{label(s)}</span>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Move ${label(s)} up`}
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                    >
                      <ArrowUp />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Move ${label(s)} down`}
                      disabled={i === steps.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Remove ${label(s)}`}
                      onClick={() => setSteps((x) => x.filter((_, j) => j !== i))}
                    >
                      <X />
                    </Button>
                  </li>
                ))}
              </ol>
            )}
            <div className="flex gap-2 pt-1">
              <Select value={pick} onValueChange={setPick}>
                <SelectTrigger className="min-w-0 flex-1" aria-label="Topic or category to add">
                  <SelectValue placeholder="Choose a topic or category…" />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectGroup>
                    <SelectLabel>Whole categories</SelectLabel>
                    {categories.map((c) => (
                      <SelectItem key={c.key} value={`category:${c.key}`} disabled={has({ type: "category", value: c.key })}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                  {grouped.map((g) => (
                    <SelectGroup key={g.group}>
                      <SelectLabel>{g.group}</SelectLabel>
                      {g.items.map((t) => (
                        <SelectItem key={t.name} value={`topic:${t.name}`} disabled={has({ type: "topic", value: t.name })}>
                          {t.name} <span className="text-muted-foreground tabular">({t.total})</span>
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
              <Button variant="outline" onClick={add} disabled={!pick || steps.length >= MAX_STEPS}>
                <Plus /> Add
              </Button>
            </div>
            {topics.length === 0 && (
              <p className="text-muted-foreground text-[12px]">No topics yet — import or create vocabulary with a topic first.</p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!valid || busy}>
            {busy && <Loader2 className="animate-spin" />} {path ? "Save changes" : "Create path"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PathCard({ path, onEdit, onDelete }: { path: LearningPathProgress; onEdit: () => void; onDelete: () => void }) {
  const router = useRouter();
  const { start, busy } = useStartSession();
  const [activating, setActivating] = useState(false);
  const next = path.nextStepIndex !== null ? path.steps[path.nextStepIndex]! : null;
  const pct = path.total ? path.learned / path.total : 0;

  const activate = async () => {
    setActivating(true);
    try {
      await api(`/api/roadmap/paths/${path.id}`, { method: "PATCH", body: { active: true } });
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setActivating(false);
    }
  };
  const continuePath = () => {
    if (!next) return;
    void start(
      next.type === "topic"
        ? { type: "TOPIC", topic: next.value, count: SESSION_SIZE }
        : { type: "TOPIC", categoryKey: next.value, count: SESSION_SIZE },
    );
  };

  return (
    <li className={cn("min-w-0 rounded-xl border p-3.5", path.active && "border-primary/50 bg-accent/30")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-[14.5px] font-semibold">{path.name}</h3>
            {path.active && (
              <span className="bg-primary text-primary-foreground shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium">Active</span>
            )}
          </div>
          <p className="text-muted-foreground tabular text-[12.5px]">
            {path.learned}/{path.total} learned · {path.steps.length} step{path.steps.length === 1 ? "" : "s"}
            {path.complete ? " · complete" : next ? ` · next: ${next.label}` : ""}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {!path.active && (
            <Button variant="ghost" size="sm" onClick={activate} disabled={activating}>
              {activating ? <Loader2 className="animate-spin" /> : <Star />} Set active
            </Button>
          )}
          <Button variant="ghost" size="icon-sm" aria-label={`Edit ${path.name}`} onClick={onEdit}>
            <Pencil />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={`Delete ${path.name}`} onClick={onDelete}>
            <Trash2 />
          </Button>
        </div>
      </div>
      <div className="bg-muted mt-2.5 h-1.5 overflow-hidden rounded-full">
        <div className="bg-primary h-full rounded-full" style={{ width: `${Math.max(1, pct * 100)}%` }} />
      </div>
      <ol className="mt-3 space-y-1">
        {path.steps.map((s, i) => (
          <li
            key={`${s.type}:${s.value}`}
            className={cn("flex items-center gap-2 text-[13px]", i === path.nextStepIndex && "font-medium")}
            aria-current={i === path.nextStepIndex ? "step" : undefined}
          >
            <StepStatusIcon step={s} next={i === path.nextStepIndex} />
            <span className={cn("min-w-0 flex-1 truncate", s.status === "complete" && "text-muted-foreground")}>
              {s.label}
              {s.type === "category" && <span className="text-muted-foreground font-normal"> · category</span>}
            </span>
            <span className="text-muted-foreground tabular shrink-0 text-[12px] font-normal">
              {s.learned}/{s.total} <span className="hidden sm:inline">· {stepHint(s)}</span>
            </span>
          </li>
        ))}
      </ol>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {next ? (
          <Button size="sm" onClick={continuePath} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <Play />} Continue path
          </Button>
        ) : (
          <p className="text-muted-foreground text-[12.5px]">
            {path.complete
              ? "Every step is learned. Pick a new path or extend this one."
              : "Nothing left to learn right now — remaining entries are not READY or their category is disabled."}
          </p>
        )}
      </div>
    </li>
  );
}

/** Custom learning paths: create, rename, reorder, delete, activate, and continue. */
export function LearningPaths({
  paths,
  topics,
  categories,
}: {
  paths: LearningPathProgress[];
  topics: TopicOption[];
  categories: { key: string; name: string }[];
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<LearningPathProgress | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorKey, setEditorKey] = useState(0);
  const [deleting, setDeleting] = useState<LearningPathProgress | null>(null);

  const openEditor = (p: LearningPathProgress | null) => {
    setEditing(p);
    setEditorKey((k) => k + 1);
    setEditorOpen(true);
  };
  const remove = async () => {
    if (!deleting) return;
    try {
      await api(`/api/roadmap/paths/${deleting.id}`, { method: "DELETE" });
      toast.success(`Deleted "${deleting.name}"`);
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setDeleting(null);
    }
  };

  return (
    <Section
      className="mt-4"
      title="Learning paths"
      description="Your own ordered sequence of topics. The active path drives the recommended next topic."
      actions={
        paths.length > 0 ? (
          <Button size="sm" variant="outline" onClick={() => openEditor(null)} disabled={paths.length >= 20}>
            <Plus /> New path
          </Button>
        ) : undefined
      }
    >
      {paths.length === 0 ? (
        <EmptyState
          icon={Route}
          title="No learning paths yet"
          description="Create a path to learn topics in your own order — for example, incident communication before system design."
          action={
            <Button size="sm" onClick={() => openEditor(null)}>
              <Plus /> Create a path
            </Button>
          }
          className="py-8"
        />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {paths.map((p) => (
            <PathCard key={p.id} path={p} onEdit={() => openEditor(p)} onDelete={() => setDeleting(p)} />
          ))}
        </ul>
      )}

      <PathEditor key={editorKey} open={editorOpen} onOpenChange={setEditorOpen} path={editing} topics={topics} categories={categories} />

      <AlertDialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete &ldquo;{deleting?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              Only the path is removed. Your vocabulary, reviews and learning progress are not affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive hover:bg-destructive/90 text-white" onClick={remove}>
              Delete path
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Section>
  );
}
