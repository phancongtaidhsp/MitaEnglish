"use client";

import { Check, CircleAlert, Eye, FileUp, Loader2, Pause, Play, RotateCcw, ShieldAlert, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Section } from "@/components/common/page";
import { VocabularyLearningView } from "@/components/vocab/vocabulary-view";
import { api, errorMessage } from "@/lib/client/api";
import { formatDate } from "@/lib/format";
import { usePreferences } from "@/components/preferences";
import { assessCompleteness } from "@/lib/vocabulary/completeness";
import { normalizeDocument, vocabularyDocumentSchema, type VocabularyDocument } from "@/lib/vocabulary/schema";
import type { VocabularyView } from "@/server/vocabulary/queries";

type Kind = "LIST" | "TEXT" | "CSV" | "JSON";

interface JobItem {
  id: string;
  order: number;
  term: string;
  sourceContext: string | null;
  status: "PENDING" | "PROCESSING" | "GENERATED" | "FAILED" | "SAVED" | "REJECTED" | "EXISTS_SHARED";
  payload: unknown;
  existingVocabularyId: string | null;
  /** The headword is a shared library entry: saving queues it for you instead of copying it. */
  existingInSharedLibrary?: boolean;
  savedVocabularyId: string | null;
  error: string | null;
  completeness: { ready: boolean; score: number; missing: number } | null;
}
interface Job {
  id: string;
  kind: string;
  status: string;
  title: string;
  total: number;
  processed: number;
  failed: number;
  options: { useAi?: boolean; note?: string | null };
  items: JobItem[];
}

const PLACEHOLDERS: Record<Kind, string> = {
  LIST: "encounter\nmitigate\ninvestigate\nclarify\ntake into account",
  TEXT: "Paste an article, documentation, a Slack thread or an email…",
  CSV: "headword,meaning_vi,definition_en,cefr,category,topic,ipa_uk,ipa_us,part_of_speech,example,example_vi,tags",
  JSON: '[{ "headword": "streamline", "senses": [ … ] }]  — or a VocabFlow vocabulary export',
};

function previewView(doc: VocabularyDocument): VocabularyView {
  return {
    id: "preview",
    doc,
    contentStatus: "DRAFT",
    completeness: assessCompleteness(doc),
    contentSource: "IMPORT",
    verification: "UNREVIEWED",
    provenance: {},
    aiModel: null,
    ownership: "private",
    canEdit: false,
    isFavorite: false,
    personalNotes: null,
    queued: false,
    hidden: false,
    introducedAt: null,
    knownAt: null,
    createdAt: "",
    updatedAt: "",
    links: {},
    collections: [],
  };
}

function ItemDialog({ job, item, onClose, onSaved }: { job: Job; item: JobItem; onClose: () => void; onSaved: () => void }) {
  const doc = item.payload ? normalizeDocument(vocabularyDocumentSchema.parse(item.payload)) : null;
  const [json, setJson] = useState(() => JSON.stringify(doc, null, 2));
  const [mode, setMode] = useState<"preview" | "edit">("preview");
  const [busy, setBusy] = useState(false);
  if (!doc) return null;
  const save = async () => {
    setBusy(true);
    try {
      await api(`/api/import/${job.id}`, { method: "POST", body: { action: "update", itemId: item.id, doc: JSON.parse(json) } });
      toast.success("Changes saved to the import preview");
      onSaved();
      onClose();
    } catch (e) {
      toast.error(e instanceof SyntaxError ? "Invalid JSON" : errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{doc.headword}</DialogTitle>
          <DialogDescription>
            Review the generated entry. Edit the JSON for quick fixes, or save it and use the full editor in the library.
          </DialogDescription>
        </DialogHeader>
        <Tabs value={mode} onValueChange={(v) => setMode(v as "preview" | "edit")}>
          <TabsList>
            <TabsTrigger value="preview">Preview</TabsTrigger>
            <TabsTrigger value="edit">Edit JSON</TabsTrigger>
          </TabsList>
        </Tabs>
        {mode === "preview" ? (
          <div className="rounded-2xl border p-4">
            <VocabularyLearningView view={previewView(doc)} mode="reveal" />
          </div>
        ) : (
          <Textarea value={json} onChange={(e) => setJson(e.target.value)} rows={22} className="font-mono text-[12px]" spellCheck={false} />
        )}
        <DialogFooter>
          {mode === "edit" && (
            <Button onClick={save} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <Check />} Save edits
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AiCompleteDialog({
  job,
  items,
  ai,
  onClose,
  onDone,
}: {
  job: Job;
  items: JobItem[];
  ai: { provider: string; baseUrl: string; model: string };
  onClose: () => void;
  onDone: () => Promise<unknown>;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const run = async () => {
    setProgress({ done: 0, total: items.length });
    let ok = 0;
    let failed = 0;
    try {
      for (let i = 0; i < items.length; i += 5) {
        const chunk = items.slice(i, i + 5);
        const r = await api<{ results: { ok: boolean; error?: string }[] }>(`/api/import/${job.id}`, {
          method: "POST",
          body: { action: "complete", itemIds: chunk.map((c) => c.id), privacyConfirmed: true },
        });
        ok += r.results.filter((x) => x.ok).length;
        const errors = r.results.filter((x) => !x.ok);
        failed += errors.length;
        setProgress({ done: Math.min(items.length, i + chunk.length), total: items.length });
        if (errors.some((x) => /budget/i.test(x.error ?? ""))) {
          toast.error(errors[0]?.error ?? "AI budget reached");
          break;
        }
      }
      toast.success(`AI completed ${ok} of ${items.length} items`, {
        description: `${failed ? `${failed} failed · ` : ""}Imported content was kept; AI only filled what was missing. Review before saving.`,
      });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      await onDone();
      onClose();
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !progress && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            Complete {items.length} draft{items.length === 1 ? "" : "s"} with AI
          </DialogTitle>
          <DialogDescription>
            AI fills only the fields that are still empty. Content from your file is never replaced, and AI content stays unverified.
          </DialogDescription>
        </DialogHeader>
        <div className="border-warning/40 bg-warning/8 rounded-xl border p-3.5">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold">
            <ShieldAlert className="text-warning size-4" /> These terms will be sent to an external AI provider
          </div>
          <p className="text-muted-foreground mt-1 text-[12.5px]">
            Destination: {ai.provider === "mock" ? "mock provider (tests, nothing leaves this computer)" : ai.baseUrl} · model {ai.model}.
            Each headword is sent with its source sentence, if any.
          </p>
          <ul className="bg-background mt-2 max-h-40 space-y-0.5 overflow-auto rounded-lg p-2.5 text-[12px]">
            {items.map((i) => (
              <li key={i.id}>
                <b>{i.term}</b>
                {i.sourceContext ? <span className="text-muted-foreground"> — “{i.sourceContext}”</span> : null}
              </li>
            ))}
          </ul>
          <label className="mt-2 flex items-center gap-2 text-[13px]">
            <Checkbox checked={confirmed} onCheckedChange={(v) => setConfirmed(!!v)} disabled={!!progress} /> I reviewed this list and
            confirm it may be sent.
          </label>
        </div>
        {progress && (
          <div className="flex items-center gap-3">
            <Progress value={Math.round((progress.done / progress.total) * 100)} className="flex-1" />
            <span className="tabular text-muted-foreground text-[13px]">
              {progress.done}/{progress.total}
            </span>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={!!progress}>
            Cancel
          </Button>
          <Button onClick={run} disabled={!confirmed || !!progress}>
            {progress ? <Loader2 className="animate-spin" /> : <Sparkles />} Complete with AI
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ImportWizard({
  initialJobId,
  recentJobs,
  ai,
}: {
  initialJobId: string | null;
  recentJobs: { id: string; title: string; status: string; total: number; processed: number; createdAt: string }[];
  ai: { enabled: boolean; reason: string | null; provider: string; baseUrl: string; model: string };
}) {
  const router = useRouter();
  const prefs = usePreferences();
  // AI needs the server setup and this user's access and own switch (prefs reflect both).
  const aiOn = ai.enabled && prefs.aiEnabled;
  const aiReason = prefs.aiEnabled ? ai.reason : (prefs.aiReason ?? ai.reason);
  const [kind, setKind] = useState<Kind>("LIST");
  const [text, setText] = useState("");
  const [useAi, setUseAi] = useState(aiOn);
  const [privacyConfirmed, setPrivacyConfirmed] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [creating, setCreating] = useState(false);
  const [running, setRunning] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [duplicates, setDuplicates] = useState<"skip" | "merge">("merge");
  const [keepAsDraft, setKeepAsDraft] = useState(false);
  const [saving, setSaving] = useState(false);
  const [openItem, setOpenItem] = useState<JobItem | null>(null);
  const [aiComplete, setAiComplete] = useState<JobItem[] | null>(null);
  const stopRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async (id: string) => {
    const j = await api<Job>(`/api/import/${id}`);
    setJob(j);
    setSelected(new Set(j.items.filter((i) => i.status === "GENERATED").map((i) => i.id)));
    return j;
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load the job from the URL on mount
    if (initialJobId) void load(initialJobId).catch((e) => toast.error(errorMessage(e)));
  }, [initialJobId, load]);

  const process = async (j: Job) => {
    setRunning(true);
    stopRef.current = false;
    try {
      for (let guard = 0; guard < 500; guard++) {
        if (stopRef.current) break;
        const r = await api<{ done: boolean; error?: string | null; job: { status: string } }>(`/api/import/${j.id}`, {
          method: "POST",
          body: { action: "process" },
        });
        if (r.error) toast.error(r.error);
        await load(j.id);
        if (r.done || r.job.status === "PAUSED") break;
      }
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setRunning(false);
    }
  };

  const create = async () => {
    setCreating(true);
    try {
      const j = await api<Job>("/api/import", {
        method: "POST",
        body: { kind, text, useAi: useAi && aiOn && (kind === "LIST" || kind === "TEXT"), privacyConfirmed },
      });
      router.replace(`/import?job=${j.id}`, { scroll: false });
      const loaded = await load(j.id);
      if (loaded.items.some((i) => i.status === "PENDING")) void process(loaded);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setCreating(false);
    }
  };

  const save = async () => {
    if (!job) return;
    setSaving(true);
    try {
      const r = await api<{ results: { outcome: string; status?: string; term: string; error?: string }[] }>(`/api/import/${job.id}`, {
        method: "POST",
        body: { action: "save", itemIds: [...selected], duplicates, keepAsDraft },
      });
      const created = r.results.filter((x) => x.outcome === "created").length;
      const merged = r.results.filter((x) => x.outcome === "merged").length;
      const skipped = r.results.filter((x) => x.outcome === "skipped").length;
      const queued = r.results.filter((x) => x.outcome === "queued").length;
      const failed = r.results.filter((x) => x.outcome === "failed");
      const ready = r.results.filter((x) => x.status === "READY").length;
      toast.success(`Saved: ${created} new, ${merged} merged, ${skipped} skipped`, {
        description: `${ready} ready to learn${queued ? ` · ${queued} already in the shared library (added to your queue)` : ""}${
          failed.length ? ` · ${failed.length} failed` : ""
        }`,
      });
      await load(job.id);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const willUseAi = useAi && aiOn && (kind === "LIST" || kind === "TEXT");
  const needsPrivacy = willUseAi;

  if (job) {
    const pct = job.total ? Math.round((job.processed / job.total) * 100) : 0;
    const selectable = job.items.filter((i) => i.status === "GENERATED");
    // CSV/JSON drafts (and any other incomplete preview) can be completed with AI when it is configured.
    const completable = selectable.filter((i) => selected.has(i.id) && i.completeness && !i.completeness.ready);
    return (
      <div className="space-y-4">
        <Section
          title={job.title}
          description={
            job.options.useAi
              ? "Complete entries generated with AI (unverified until you review them)."
              : "Imported without AI: incomplete entries are saved as drafts you can complete later."
          }
          actions={
            <Button variant="ghost" size="sm" onClick={() => (setJob(null), router.replace("/import"))}>
              New import
            </Button>
          }
        >
          {job.options.note && (
            <p className="bg-muted/70 text-muted-foreground mb-3 rounded-lg px-3 py-2 text-[13px]">{job.options.note}</p>
          )}
          <div className="flex items-center gap-3">
            <Progress value={pct} className="flex-1" />
            <span className="tabular text-muted-foreground text-[13px]">
              {job.processed}/{job.total} processed{job.failed ? ` · ${job.failed} failed` : ""}
            </span>
            {job.items.some((i) => i.status === "PENDING" || i.status === "PROCESSING") &&
              (running ? (
                <Button size="sm" variant="outline" onClick={() => (stopRef.current = true)}>
                  <Pause /> Pause
                </Button>
              ) : (
                <Button
                  size="sm"
                  onClick={async () => {
                    await api(`/api/import/${job.id}`, { method: "POST", body: { action: "resume" } });
                    void process(job);
                  }}
                >
                  <Play /> {job.processed ? "Resume" : "Start"}
                </Button>
              ))}
          </div>
        </Section>

        <div className="bg-card overflow-hidden rounded-2xl border">
          <div className="flex flex-wrap items-center gap-3 border-b px-4 py-3">
            <Checkbox
              checked={selectable.length > 0 && selectable.every((i) => selected.has(i.id))}
              onCheckedChange={(v) => setSelected(v ? new Set(selectable.map((i) => i.id)) : new Set())}
              aria-label="Select all"
            />
            <span className="text-[13px] font-medium">{selected.size} selected</span>
            <div className="ml-auto flex flex-wrap items-center gap-3 text-[13px]">
              <RadioGroup value={duplicates} onValueChange={(v) => setDuplicates(v as "skip" | "merge")} className="flex gap-3">
                <label className="flex items-center gap-1.5">
                  <RadioGroupItem value="merge" /> Merge into existing
                </label>
                <label className="flex items-center gap-1.5">
                  <RadioGroupItem value="skip" /> Skip existing
                </label>
              </RadioGroup>
              <label className="flex items-center gap-1.5">
                <Switch checked={keepAsDraft} onCheckedChange={setKeepAsDraft} /> Save as drafts
              </label>
              {aiOn && !job.options.useAi && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={completable.length === 0 || saving || running}
                  onClick={() => setAiComplete(completable)}
                  title="Fill missing information in the selected incomplete drafts with AI"
                >
                  <Sparkles /> Complete {completable.length || ""} with AI
                </Button>
              )}
              <Button size="sm" disabled={selected.size === 0 || saving || running} onClick={save}>
                {saving ? <Loader2 className="animate-spin" /> : <Check />} Save selected
              </Button>
            </div>
          </div>
          <ul className="divide-y">
            {job.items.map((i) => (
              <li
                key={i.id}
                className={cn("flex flex-wrap items-center gap-3 px-4 py-2.5 text-[13.5px]", i.status === "REJECTED" && "opacity-50")}
              >
                <Checkbox
                  disabled={i.status !== "GENERATED"}
                  checked={selected.has(i.id)}
                  onCheckedChange={(v) =>
                    setSelected((s) => {
                      const n = new Set(s);
                      if (v) n.add(i.id);
                      else n.delete(i.id);
                      return n;
                    })
                  }
                  aria-label={`Select ${i.term}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{i.term}</span>
                    {i.existingVocabularyId && (
                      <Link
                        href={`/library/${i.existingVocabularyId}`}
                        className="bg-warning/12 text-warning rounded px-1.5 text-[11px] font-medium"
                      >
                        {i.existingInSharedLibrary ? "already in the shared library" : "already in library"}
                      </Link>
                    )}
                  </div>
                  {i.sourceContext && <div className="text-muted-foreground truncate text-[12px]">“{i.sourceContext}”</div>}
                  {i.error && <div className="text-destructive text-[12px]">{i.error}</div>}
                </div>
                <span className="text-muted-foreground text-[12px]">
                  {i.status === "GENERATED" && i.completeness
                    ? i.completeness.ready
                      ? "complete"
                      : `${i.completeness.score}% · ${i.completeness.missing} missing`
                    : i.status === "EXISTS_SHARED"
                      ? "in the shared library · added to your queue"
                      : i.status.toLowerCase()}
                </span>
                {i.status === "PROCESSING" && <Loader2 className="text-muted-foreground size-4 animate-spin" />}
                {(i.status === "SAVED" || i.status === "EXISTS_SHARED") && i.savedVocabularyId && (
                  <Link className="text-primary text-[12.5px] hover:underline" href={`/library/${i.savedVocabularyId}`}>
                    Open
                  </Link>
                )}
                {i.status === "GENERATED" && (
                  <>
                    <Button size="icon-sm" variant="ghost" aria-label={`Preview ${i.term}`} onClick={() => setOpenItem(i)}>
                      <Eye />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Reject ${i.term}`}
                      onClick={async () => (
                        await api(`/api/import/${job.id}`, { method: "POST", body: { action: "update", itemId: i.id, reject: true } }),
                        load(job.id)
                      )}
                    >
                      <X />
                    </Button>
                  </>
                )}
                {i.status === "REJECTED" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => (
                      await api(`/api/import/${job.id}`, { method: "POST", body: { action: "update", itemId: i.id, reject: false } }),
                      load(job.id)
                    )}
                  >
                    Undo
                  </Button>
                )}
                {i.status === "FAILED" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => (
                      await api(`/api/import/${job.id}`, { method: "POST", body: { action: "retry", itemId: i.id } }),
                      load(job.id)
                    )}
                  >
                    <RotateCcw /> Retry
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
        {openItem && <ItemDialog job={job} item={openItem} onClose={() => setOpenItem(null)} onSaved={() => load(job.id)} />}
        {aiComplete && (
          <AiCompleteDialog job={job} items={aiComplete} ai={ai} onClose={() => setAiComplete(null)} onDone={() => load(job.id)} />
        )}
      </div>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <Section>
        <Tabs value={kind} onValueChange={(v) => (setKind(v as Kind), setPrivacyConfirmed(false))}>
          <TabsList>
            <TabsTrigger value="LIST">Word list</TabsTrigger>
            <TabsTrigger value="TEXT">Text / article</TabsTrigger>
            <TabsTrigger value="CSV">CSV</TabsTrigger>
            <TabsTrigger value="JSON">JSON</TabsTrigger>
          </TabsList>
        </Tabs>
        <p className="text-muted-foreground mt-3 text-[13px]">
          {kind === "LIST" && "One word or phrase per line (or comma-separated). Duplicates are removed and existing entries detected."}
          {kind === "TEXT" && "Useful words, phrasal verbs, collocations and idioms are extracted, with the sentence they came from."}
          {kind === "CSV" && "Header row required. Flat CSV creates draft entries; missing sections can be completed later."}
          {kind === "JSON" && "Complete VocabFlow documents import as READY when they pass validation."}
        </p>
        <Textarea
          value={text}
          onChange={(e) => (setText(e.target.value), setPrivacyConfirmed(false))}
          placeholder={PLACEHOLDERS[kind]}
          rows={12}
          className="mt-3 font-mono text-[13px]"
          aria-label="Import input"
        />
        {(kind === "CSV" || kind === "JSON") && (
          <div className="mt-2">
            <input
              ref={fileRef}
              type="file"
              accept={kind === "CSV" ? ".csv,text/csv" : ".json,application/json"}
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) setText(await f.text());
              }}
            />
            <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
              <FileUp /> Choose file
            </Button>
          </div>
        )}
        {needsPrivacy && text.trim() && (
          <div className="border-warning/40 bg-warning/8 mt-4 rounded-xl border p-3.5">
            <div className="flex items-center gap-2 text-[13.5px] font-semibold">
              <ShieldAlert className="text-warning size-4" /> This text will be sent to an external AI provider
            </div>
            <p className="text-muted-foreground mt-1 text-[12.5px]">
              Destination: {ai.provider === "mock" ? "mock provider (tests, nothing leaves this computer)" : ai.baseUrl} · model {ai.model}.
              Remove confidential workplace details before continuing. Instructions inside the text are ignored by the AI.
            </p>
            <pre className="bg-background mt-2 max-h-40 overflow-auto rounded-lg p-2.5 text-[12px] whitespace-pre-wrap">
              {text.slice(0, 4000)}
              {text.length > 4000 ? "\n…" : ""}
            </pre>
            <label className="mt-2 flex items-center gap-2 text-[13px]">
              <Checkbox checked={privacyConfirmed} onCheckedChange={(v) => setPrivacyConfirmed(!!v)} /> I reviewed this text and confirm it
              may be sent.
            </label>
          </div>
        )}
        <div className="mt-4 flex items-center gap-2">
          <Button onClick={create} disabled={!text.trim() || creating || (needsPrivacy && !privacyConfirmed)}>
            {creating ? <Loader2 className="animate-spin" /> : willUseAi ? <Sparkles /> : <FileUp />}{" "}
            {willUseAi ? "Extract & generate preview" : "Create preview"}
          </Button>
        </div>
      </Section>
      <div className="space-y-4">
        <Section title="AI generation">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="use-ai" className="text-[13.5px]">
              Generate complete entries
            </Label>
            <Switch id="use-ai" checked={useAi && aiOn} disabled={!aiOn || kind === "CSV" || kind === "JSON"} onCheckedChange={setUseAi} />
          </div>
          <p className="text-muted-foreground mt-2 text-[12.5px]">
            {aiOn ? (
              "Each entry is generated in one request, cached, and counted against your AI budget. Processing can be paused and resumed."
            ) : (
              <span className="flex gap-1.5">
                <CircleAlert className="mt-0.5 size-3.5 shrink-0" /> {aiReason} Without AI, words are saved as drafts to complete manually;
                text uses a simple frequency heuristic.
              </span>
            )}
          </p>
        </Section>
        {recentJobs.length > 0 && (
          <Section title="Recent imports" description="Jobs are stored in SQLite and can be resumed.">
            <ul className="space-y-1.5 text-[13px]">
              {recentJobs.map((j) => (
                <li key={j.id}>
                  <button
                    className="hover:bg-muted w-full rounded-lg px-2 py-1.5 text-left"
                    onClick={() => (router.replace(`/import?job=${j.id}`), load(j.id))}
                  >
                    <div className="truncate font-medium">{j.title}</div>
                    <div className="text-muted-foreground">
                      {j.status.toLowerCase()} · {j.processed}/{j.total} · {formatDate(j.createdAt, prefs.timezone)}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
    </div>
  );
}
