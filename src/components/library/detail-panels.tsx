"use client";

import {
  Archive,
  ArchiveRestore,
  BadgeCheck,
  CircleDashed,
  Eye,
  EyeOff,
  GraduationCap,
  Heart,
  ListPlus,
  Loader2,
  MoreHorizontal,
  Pencil,
  Play,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePreferences } from "@/components/preferences";
import { CompletenessBar, ContentStatusBadge, LearningStatusBadge } from "@/components/vocab/primitives";
import { VocabularyLearningView } from "@/components/vocab/vocabulary-view";
import { api, errorMessage } from "@/lib/client/api";
import { formatDate, formatDateTime } from "@/lib/format";
import { EXERCISE_META, type ExerciseType } from "@/lib/practice/types";
import { CONTENT_SECTIONS, VERIFICATION_LABELS, type ContentSection, type VerificationStatus } from "@/lib/vocabulary/constants";
import type { VocabularyDocument } from "@/lib/vocabulary/schema";
import { SECTION_LABELS } from "@/lib/vocabulary/sections";
import type { getVocabularyLearning, VocabularyView } from "@/server/vocabulary/queries";

type Learning = Awaited<ReturnType<typeof getVocabularyLearning>>;

async function action(id: string, body: Record<string, unknown>, success: string) {
  try {
    await api(`/api/vocabulary/${id}/actions`, { method: "POST", body });
    toast.success(success);
    return true;
  } catch (e) {
    toast.error(errorMessage(e));
    return false;
  }
}

export function DetailActions({ view }: { view: VocabularyView }) {
  const router = useRouter();
  const [fav, setFav] = useState(view.isFavorite);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [enrichOpen, setEnrichOpen] = useState(false);
  const prefs = usePreferences();
  const ready = view.contentStatus === "READY";
  const run = async (body: Record<string, unknown>, msg: string) => {
    setBusy(true);
    if (await action(view.id, body, msg)) router.refresh();
    setBusy(false);
  };
  return (
    <>
      <Button
        size="icon-sm"
        variant="outline"
        aria-label={fav ? "Remove from favorites" : "Add to favorites"}
        aria-pressed={fav}
        onClick={async () => {
          setFav(!fav);
          if (!(await action(view.id, { action: "favorite", value: !fav }, fav ? "Removed from favorites" : "Added to favorites")))
            setFav(fav);
        }}
      >
        <Heart className={cn(fav && "fill-status-weak text-status-weak")} />
      </Button>
      {ready && !view.introducedAt && (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() =>
            run({ action: "queue", value: !view.queued }, view.queued ? "Removed from the learning queue" : "Added to the learning queue")
          }
        >
          <ListPlus /> {view.queued ? "Queued" : "Learn soon"}
        </Button>
      )}
      <Button size="sm" variant="outline" asChild>
        <Link href={`/practice?ids=${view.id}`}>
          <GraduationCap /> Practise
        </Link>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="outline" aria-label="More actions">
            {busy ? <Loader2 className="animate-spin" /> : <MoreHorizontal />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {view.canEdit && (
            <DropdownMenuItem asChild>
              <Link href={`/library/${view.id}/edit`}>
                <Pencil /> Edit entry
              </Link>
            </DropdownMenuItem>
          )}
          {view.canEdit && prefs.aiEnabled && (
            <DropdownMenuItem onSelect={() => setEnrichOpen(true)}>
              <Sparkles /> Complete / regenerate with AI
            </DropdownMenuItem>
          )}
          {ready && !view.introducedAt && (
            <>
              <DropdownMenuItem onSelect={() => run({ action: "introduce" }, "Added to your learning cards")}>
                <Play /> Start learning now
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => run({ action: "known" }, "Marked as already known")}>
                <BadgeCheck /> Mark as already known
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuItem
            onSelect={() =>
              run({ action: "hide", value: !view.hidden }, view.hidden ? "You will be taught this word again" : "Hidden from your learning")
            }
          >
            {view.hidden ? (
              <>
                <Eye /> Show in my learning again
              </>
            ) : (
              <>
                <EyeOff /> Hide from my learning
              </>
            )}
          </DropdownMenuItem>
          {view.canEdit && (
            <>
              <DropdownMenuSeparator />
              {view.contentStatus === "ARCHIVED" ? (
                <DropdownMenuItem onSelect={() => run({ action: "restore" }, "Restored")}>
                  <ArchiveRestore /> Restore
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onSelect={() => run({ action: "archive" }, "Archived")}>
                  <Archive /> Archive
                </DropdownMenuItem>
              )}
              <DropdownMenuItem variant="destructive" onSelect={() => setConfirmDelete(true)}>
                <Trash2 /> Delete permanently
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{view.doc.headword}”?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the entry with its cards, review history and practice history.{" "}
              {view.ownership === "shared"
                ? "A shared word that anyone else has learned or saved cannot be deleted: archive it instead. The safety backup saved first covers your own data only, not the shared word."
                : "A safety backup of your data is saved first. Archive it instead if you might want it back."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive hover:bg-destructive/90 text-white"
              onClick={async () => {
                try {
                  await api("/api/vocabulary/bulk", { method: "POST", body: { action: "delete", ids: [view.id] } });
                  toast.success("Deleted");
                  router.push("/library");
                } catch (e) {
                  toast.error(errorMessage(e));
                }
              }}
            >
              Delete permanently
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {enrichOpen && <EnrichDialog view={view} onClose={() => setEnrichOpen(false)} />}
    </>
  );
}

interface EnrichPreview {
  before: VocabularyDocument;
  after: VocabularyDocument;
  applied: ContentSection[];
  preserved: ContentSection[];
  reportBefore: { score: number; ready: boolean };
  reportAfter: { score: number; ready: boolean; errors: { message: string; section: string }[] };
  uncertainties: string[];
  model: string;
  cached: boolean;
}

function EnrichDialog({ view, onClose }: { view: VocabularyView; onClose: () => void }) {
  const router = useRouter();
  const [sections, setSections] = useState<ContentSection[]>(() =>
    view.completeness.ready ? [] : [...new Set(view.completeness.errors.map((e) => e.section as ContentSection))],
  );
  const [overwrite, setOverwrite] = useState<ContentSection[]>([]);
  const [preview, setPreview] = useState<EnrichPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const manual = CONTENT_SECTIONS.filter((s) => view.provenance[s]?.manual);

  const generate = async (regenerate = false) => {
    setBusy(true);
    try {
      setPreview(
        await api<EnrichPreview>(`/api/vocabulary/${view.id}/enrich`, {
          method: "POST",
          body: { sections: sections.length ? sections : undefined, overwrite, regenerate },
        }),
      );
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      await api(`/api/vocabulary/${view.id}/enrich`, { method: "PUT", body: { doc: preview.after, model: preview.model } });
      toast.success("AI changes saved", { description: "AI-generated content stays marked as unverified until you verify it." });
      onClose();
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Complete “{view.doc.headword}” with AI</DialogTitle>
          <DialogDescription>
            Nothing is saved until you review the preview. Sections you edited by hand are preserved unless you choose to overwrite them.
          </DialogDescription>
        </DialogHeader>
        {!preview ? (
          <div className="space-y-4">
            <div>
              <div className="mb-2 text-[13px] font-medium">Sections to complete or regenerate (none selected = all)</div>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {CONTENT_SECTIONS.filter((s) => s !== "basics").map((s) => (
                  <label key={s} className="flex items-center gap-2 text-[13px]">
                    <Checkbox
                      checked={sections.includes(s)}
                      onCheckedChange={(v) => setSections((cur) => (v ? [...cur, s] : cur.filter((x) => x !== s)))}
                    />
                    {SECTION_LABELS[s]}
                  </label>
                ))}
              </div>
            </div>
            {manual.length > 0 && (
              <div>
                <div className="mb-2 text-[13px] font-medium">Manually edited sections — overwrite?</div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {manual.map((s) => (
                    <label key={s} className="flex items-center gap-2 text-[13px]">
                      <Switch
                        checked={overwrite.includes(s)}
                        onCheckedChange={(v) => setOverwrite((cur) => (v ? [...cur, s] : cur.filter((x) => x !== s)))}
                      />
                      {SECTION_LABELS[s]}
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="bg-muted/60 flex flex-wrap items-center gap-3 rounded-xl px-3 py-2.5 text-[13px]">
              <span>
                Completeness {preview.reportBefore.score}% → <b>{preview.reportAfter.score}%</b>
              </span>
              <span>Updated: {preview.applied.map((s) => SECTION_LABELS[s]).join(", ") || "nothing"}</span>
              {preview.preserved.length > 0 && <span>Kept your edits: {preview.preserved.map((s) => SECTION_LABELS[s]).join(", ")}</span>}
              <span className="text-muted-foreground">
                {preview.model}
                {preview.cached ? " · cached" : ""}
              </span>
            </div>
            {preview.uncertainties.length > 0 && (
              <div className="border-warning/40 bg-warning/8 rounded-xl border px-3 py-2 text-[13px]">
                <b>Model uncertainties:</b> {preview.uncertainties.join(" · ")}
              </div>
            )}
            <div className="max-h-[50dvh] overflow-y-auto rounded-2xl border p-4">
              <VocabularyLearningView view={{ ...view, doc: preview.after }} mode="reveal" />
            </div>
          </div>
        )}
        <DialogFooter>
          {preview ? (
            <>
              <Button variant="ghost" onClick={() => generate(true)} disabled={busy}>
                Regenerate
              </Button>
              <Button onClick={save} disabled={busy}>
                {busy ? <Loader2 className="animate-spin" /> : null} Save changes
              </Button>
            </>
          ) : (
            <Button onClick={() => generate(false)} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <Sparkles />} Generate preview
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function EntryStatusPanel({ view }: { view: VocabularyView }) {
  const router = useRouter();
  const [verification, setVerification] = useState(view.verification as VerificationStatus);
  const c = view.completeness;
  return (
    <section className="bg-card rounded-2xl border p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-[15px] font-semibold">Content</h2>
        <ContentStatusBadge status={view.contentStatus} />
      </div>
      <div className="mt-3">
        <CompletenessBar score={c.score} />
      </div>
      {c.errors.length > 0 ? (
        <ul className="mt-3 space-y-1.5 text-[12.5px]">
          {c.errors.slice(0, 8).map((e, i) => (
            <li key={i} className="text-muted-foreground flex gap-1.5">
              <CircleDashed className="text-warning mt-0.5 size-3.5 shrink-0" /> {e.message}
            </li>
          ))}
          {c.errors.length > 8 && <li className="text-muted-foreground">+{c.errors.length - 8} more</li>}
          {view.canEdit && (
            <li>
              <Link href={`/library/${view.id}/edit`} className="text-primary text-[13px] font-medium hover:underline">
                Complete missing information →
              </Link>
            </li>
          )}
        </ul>
      ) : (
        <p className="text-muted-foreground mt-2 text-[12.5px]">All mandatory information is present.</p>
      )}
      <dl className="mt-4 space-y-2 border-t pt-3 text-[13px]">
        <div className="flex justify-between gap-2">
          <dt className="text-muted-foreground">Library</dt>
          <dd>{view.ownership === "shared" ? "Shared library" : "Private (only you)"}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted-foreground">Source</dt>
          <dd>
            {view.contentSource.charAt(0) + view.contentSource.slice(1).toLowerCase()}
            {view.aiModel ? ` · ${view.aiModel}` : ""}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted-foreground">CEFR</dt>
          <dd>
            {view.doc.cefr ?? "—"} {view.doc.cefrSource === "ESTIMATED" ? "(estimated)" : ""}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted-foreground">{view.canEdit ? "Edited by you" : "Edited by hand"}</dt>
          <dd className="text-right">
            {CONTENT_SECTIONS.filter((s) => view.provenance[s]?.manual)
              .map((s) => SECTION_LABELS[s])
              .join(", ") || "—"}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted-foreground">AI-generated</dt>
          <dd className="text-right">
            {CONTENT_SECTIONS.filter((s) => view.provenance[s]?.source === "AI")
              .map((s) => SECTION_LABELS[s])
              .join(", ") || "—"}
          </dd>
        </div>
      </dl>
      <div className="bg-muted/60 mt-3 rounded-xl px-3 py-2.5">
        <div className="flex items-center gap-1.5 text-[12.5px] font-medium">
          <ShieldCheck className="size-3.5" /> Linguistic verification
        </div>
        <p className="text-muted-foreground mt-0.5 text-[12.5px]">{VERIFICATION_LABELS[verification]}</p>
        {view.canEdit && (
          <Button
            size="xs"
            variant="outline"
            className="mt-2"
            onClick={async () => {
              const next = verification === "HUMAN_VERIFIED" ? "UNREVIEWED" : "HUMAN_VERIFIED";
              if (
                await action(
                  view.id,
                  { action: "verify", value: next },
                  next === "HUMAN_VERIFIED" ? "Marked as verified by you" : "Verification removed",
                )
              ) {
                setVerification(next);
                router.refresh();
              }
            }}
          >
            {verification === "HUMAN_VERIFIED" ? "Remove verification" : "I checked this entry"}
          </Button>
        )}
      </div>
    </section>
  );
}

const RATING = ["", "Again", "Hard", "Good", "Easy"];

export function LearningPanel({ view, learning }: { view: VocabularyView; learning: Learning }) {
  const router = useRouter();
  const prefs = usePreferences();
  const p = learning.progress;
  const fmt = (d: string | null) => formatDate(d, prefs.timezone);
  const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${Math.round(v * 100)}%`);
  return (
    <section className="bg-card rounded-2xl border p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-[15px] font-semibold">Learning</h2>
        <LearningStatusBadge status={p?.learningStatus ?? "NEW"} weak={p?.isWeak} />
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[13px]">
        {(
          [
            ["Introduced", learning.milestones.introducedAt],
            ["Known", learning.milestones.knownAt],
            ["Weak since", learning.milestones.weakSince],
            ["Recovered", learning.milestones.recoveredAt],
          ] as const
        )
          .filter(([k, v]) => v !== null || k === "Introduced")
          .map(([k, v]) => (
            <div key={k}>
              <dt className="text-muted-foreground text-[11.5px]">{k}</dt>
              <dd className="tabular font-medium">{v ? fmt(v) : "—"}</dd>
            </div>
          ))}
      </dl>
      {!view.introducedAt ? (
        <p className="text-muted-foreground mt-2 text-[13px]">
          Not learned yet.{" "}
          {view.contentStatus === "READY" ? "It will appear in a future session, or use “Learn soon”." : "Complete the content first."}
        </p>
      ) : (
        <>
          <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[13px]">
            {[
              ["Next review", fmt(p?.nextDueAt ? String(p.nextDueAt) : null)],
              ["Last review", fmt(p?.lastReviewedAt ? String(p.lastReviewedAt) : null)],
              ["Stability", p?.stability !== null && p?.stability !== undefined ? `${p.stability.toFixed(1)} d` : "—"],
              ["Difficulty", p?.difficulty !== null && p?.difficulty !== undefined ? `${p.difficulty.toFixed(1)} / 10` : "—"],
              ["Retrievability (est.)", pct(p?.retrievability)],
              ["Lapses", String(p?.lapses ?? 0)],
              ["Recognition accuracy", pct(p?.recognitionAccuracy)],
              ["Production accuracy", pct(p?.productionAccuracy)],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-muted-foreground text-[11.5px]">{k}</dt>
                <dd className="tabular font-medium">{v}</dd>
              </div>
            ))}
          </dl>
          {p?.isWeak && p.weakReasons.length > 0 && (
            <div className="bg-status-weak/8 mt-3 rounded-xl px-3 py-2 text-[12.5px]">
              <div className="text-status-weak font-medium">Why it&apos;s weak</div>
              <ul className="text-muted-foreground mt-1 list-disc pl-4">
                {p.weakReasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      <Tabs defaultValue="cards" className="mt-4">
        <TabsList className="w-full">
          <TabsTrigger value="cards">Cards</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
          <TabsTrigger value="reviews">Reviews</TabsTrigger>
          <TabsTrigger value="mistakes">Practice</TabsTrigger>
        </TabsList>
        <TabsContent value="history">
          {learning.timeline.length === 0 ? (
            <p className="text-muted-foreground py-3 text-center text-[12.5px]">No learning history yet.</p>
          ) : (
            <ol className="max-h-72 space-y-0 overflow-y-auto border-l pl-3 text-[12.5px]" aria-label="Learning timeline">
              {learning.timeline.map((e, i) => (
                <li key={`${e.kind}-${"id" in e ? e.id : e.label}-${i}`} className="relative py-1.5">
                  <span
                    aria-hidden
                    className={cn(
                      "absolute top-[11px] -left-[17px] size-2 rounded-full",
                      e.tone === "good" ? "bg-success" : e.tone === "bad" ? "bg-status-weak" : "bg-muted-foreground/50",
                    )}
                  />
                  <div className={cn(e.kind === "milestone" && "font-medium")}>
                    {e.kind === "attempt"
                      ? `Practice · ${EXERCISE_META[e.exerciseType as ExerciseType]?.label ?? e.exerciseType}${
                          e.tone === "good" ? " ✓" : e.tone === "bad" ? " ✗" : ""
                        }`
                      : e.label}
                  </div>
                  <div className="text-muted-foreground tabular text-[11.5px]">{formatDateTime(e.at, prefs.timezone)}</div>
                </li>
              ))}
            </ol>
          )}
        </TabsContent>
        <TabsContent value="cards" className="space-y-2">
          {learning.cards.length === 0 && <p className="text-muted-foreground py-3 text-center text-[12.5px]">No cards yet.</p>}
          {learning.cards.map((c) => (
            <div key={c.id} className="rounded-lg border px-3 py-2 text-[12.5px]">
              <div className="flex items-center justify-between">
                <span className="font-medium">
                  {c.kind === "RECOGNITION" ? "Recognition" : "Production"} · sense {c.senseOrder + 1}
                </span>
                <label className="text-muted-foreground flex items-center gap-1.5">
                  Suspend
                  <Switch
                    checked={c.suspended}
                    onCheckedChange={async (v) => {
                      if (await action(view.id, { action: "suspend-card", cardId: c.id, value: v }, v ? "Card suspended" : "Card resumed"))
                        router.refresh();
                    }}
                  />
                </label>
              </div>
              <div className="text-muted-foreground tabular mt-1">
                {["New", "Learning", "Review", "Relearning"][c.state]} · due {fmt(c.due)} · S {c.stability.toFixed(1)}d · D{" "}
                {c.difficulty.toFixed(1)} · R {pct(c.retrievability)}
                {c.isLeech && <span className="text-status-weak ml-1">· leech</span>}
              </div>
            </div>
          ))}
        </TabsContent>
        <TabsContent value="reviews">
          {learning.reviews.length === 0 ? (
            <p className="text-muted-foreground py-3 text-center text-[12.5px]">No reviews yet.</p>
          ) : (
            <ul className="max-h-72 space-y-1 overflow-y-auto text-[12.5px]">
              {learning.reviews.map((r) => (
                <li key={r.id} className="flex justify-between gap-2 border-b py-1.5 last:border-0">
                  <span>
                    {formatDateTime(r.reviewedAt, prefs.timezone)} · {r.kind === "RECOGNITION" ? "rec" : "prod"}
                  </span>
                  <span className={cn("font-medium", r.rating === 1 ? "text-status-weak" : "text-foreground")}>{RATING[r.rating]}</span>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
        <TabsContent value="mistakes">
          {learning.attempts.length === 0 ? (
            <p className="text-muted-foreground py-3 text-center text-[12.5px]">No practice attempts yet.</p>
          ) : (
            <ul className="max-h-72 space-y-1.5 overflow-y-auto text-[12.5px]">
              {learning.attempts.map((a) => (
                <li key={a.id} className="border-b pb-1.5 last:border-0">
                  <div className="flex justify-between gap-2">
                    <span>
                      {EXERCISE_META[a.type as ExerciseType]?.label ?? a.type}
                      <span className="text-muted-foreground tabular ml-1.5 text-[11.5px]">
                        {formatDateTime(a.createdAt, prefs.timezone)}
                      </span>
                    </span>
                    <span className={a.isCorrect ? "text-success" : a.isCorrect === false ? "text-status-weak" : "text-muted-foreground"}>
                      {a.isCorrect ? "✓" : a.isCorrect === false ? "✗" : "–"}
                    </span>
                  </div>
                  {a.isCorrect === false && (
                    <div className="text-muted-foreground">
                      You: “{a.userAnswer ?? "—"}” · expected: “{a.expectedAnswer ?? "—"}”
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
      </Tabs>
    </section>
  );
}
