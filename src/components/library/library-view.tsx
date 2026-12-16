"use client";

import {
  Archive,
  ArchiveRestore,
  ChevronLeft,
  ChevronRight,
  Download,
  EyeOff,
  FolderMinus,
  FolderOpen,
  Heart,
  LayoutGrid,
  List,
  ListPlus,
  Loader2,
  Pencil,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { EmptyState } from "@/components/common/page";
import { usePreferences } from "@/components/preferences";
import { CefrBadge, CompletenessBar, ContentStatusBadge, LearningStatusBadge, posLabel } from "@/components/vocab/primitives";
import { ApiError, api, errorMessage } from "@/lib/client/api";
import { formatDate } from "@/lib/format";
import {
  CEFR_LEVELS,
  CONTENT_SOURCES,
  CONTENT_STATUSES,
  PARTS_OF_SPEECH,
  ROADMAP_CATEGORIES,
  ROADMAP_CATEGORY_DEFAULTS,
  VOCAB_TYPES,
  VOCAB_TYPE_LABELS,
} from "@/lib/vocabulary/constants";
import { LEARNING_STATUSES, LEARNING_STATUS_LABELS } from "@/lib/vocabulary/filters";
import type { LibraryRow } from "@/server/vocabulary/queries";

interface ListData {
  items: LibraryRow[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
}
interface Facets {
  topics: { name: string; categoryKey: string | null }[];
  tags: string[];
  collections: { id: string; name: string; description: string | null; count: number }[];
  statusCounts: Record<string, number>;
}

const SORTS: { value: string; label: string }[] = [
  { value: "updatedAt:desc", label: "Recently updated" },
  { value: "createdAt:desc", label: "Newest" },
  { value: "headword:asc", label: "A → Z" },
  { value: "cefr:asc", label: "CEFR level" },
  { value: "priority:desc", label: "Priority" },
  { value: "nextDue:asc", label: "Next review" },
  { value: "difficulty:desc", label: "Hardest (FSRS)" },
  { value: "accuracy:asc", label: "Lowest accuracy" },
  { value: "lastReview:desc", label: "Last reviewed" },
  { value: "completeness:asc", label: "Least complete" },
  { value: "introduced:desc", label: "Recently introduced" },
];

function useQueryState() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const set = (patch: Record<string, string | null | undefined>, resetPage = true) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === undefined || v === "") next.delete(k);
      else next.set(k, v);
    }
    if (resetPage) next.delete("page");
    startTransition(() => router.replace(`${pathname}?${next.toString()}`, { scroll: false }));
  };
  const getList = (k: string) => (params.get(k) ?? "").split(",").filter(Boolean);
  const toggleList = (k: string, value: string) => {
    const cur = new Set(getList(k));
    if (cur.has(value)) cur.delete(value);
    else cur.add(value);
    set({ [k]: [...cur].join(",") });
  };
  return { params, set, getList, toggleList, pending };
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-full border px-2.5 py-1 text-[12.5px] transition-colors",
        active ? "border-primary bg-primary/10 text-primary font-medium" : "hover:bg-muted",
      )}
    >
      {children}
    </button>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-[12.5px]">{label}</Label>
      <Select value={value || "__all"} onValueChange={(v) => onChange(v === "__all" ? "" : v)}>
        <SelectTrigger className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__all">Any</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function FiltersSheet({ facets }: { facets: Facets }) {
  const q = useQueryState();
  const p = q.params;
  const active = [...p.keys()].filter((k) => !["q", "sort", "order", "page", "view", "pageSize"].includes(k)).length;
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="outline" className="relative">
          <SlidersHorizontal /> Filters
          {active > 0 && (
            <span className="bg-primary text-primary-foreground ml-1 rounded-full px-1.5 text-[11px] font-semibold">{active}</span>
          )}
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Filters</SheetTitle>
          <SheetDescription>Combine filters to find exactly what to study or fix.</SheetDescription>
        </SheetHeader>
        <div className="space-y-5 px-4">
          <div className="space-y-1.5">
            <Label className="text-[12.5px]">CEFR level</Label>
            <div className="flex flex-wrap gap-1.5">
              {CEFR_LEVELS.map((l) => (
                <Chip key={l} active={q.getList("cefr").includes(l)} onClick={() => q.toggleList("cefr", l)}>
                  {l}
                </Chip>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-[12.5px]">Learning status</Label>
            <div className="flex flex-wrap gap-1.5">
              {LEARNING_STATUSES.map((s) => (
                <Chip key={s} active={q.getList("learningStatus").includes(s)} onClick={() => q.toggleList("learningStatus", s)}>
                  {LEARNING_STATUS_LABELS[s]}
                </Chip>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-[12.5px]">Content status</Label>
            <div className="flex flex-wrap gap-1.5">
              {CONTENT_STATUSES.map((s) => (
                <Chip key={s} active={q.getList("contentStatus").includes(s)} onClick={() => q.toggleList("contentStatus", s)}>
                  {s.charAt(0) + s.slice(1).toLowerCase()} {facets.statusCounts[s] ? `(${facets.statusCounts[s]})` : ""}
                </Chip>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <FilterSelect
              label="Category"
              value={q.getList("category")[0] ?? ""}
              onChange={(v) => q.set({ category: v })}
              options={ROADMAP_CATEGORIES.map((c) => ({ value: c, label: ROADMAP_CATEGORY_DEFAULTS[c].name }))}
            />
            <FilterSelect
              label="Topic"
              value={p.get("topic") ?? ""}
              onChange={(v) => q.set({ topic: v })}
              options={facets.topics.map((t) => ({ value: t.name, label: t.name }))}
            />
            <FilterSelect
              label="Type"
              value={q.getList("type")[0] ?? ""}
              onChange={(v) => q.set({ type: v })}
              options={VOCAB_TYPES.map((t) => ({ value: t, label: VOCAB_TYPE_LABELS[t].en }))}
            />
            <FilterSelect
              label="Part of speech"
              value={q.getList("pos")[0] ?? ""}
              onChange={(v) => q.set({ pos: v })}
              options={PARTS_OF_SPEECH.map((t) => ({ value: t, label: posLabel(t).en }))}
            />
            <FilterSelect
              label="Completeness"
              value={p.get("completeness") ?? ""}
              onChange={(v) => q.set({ completeness: v })}
              options={[
                { value: "complete", label: "Complete" },
                { value: "incomplete", label: "Missing information" },
              ]}
            />
            <FilterSelect
              label="Due"
              value={p.get("due") ?? ""}
              onChange={(v) => q.set({ due: v })}
              options={[
                { value: "overdue", label: "Overdue" },
                { value: "today", label: "Due today" },
                { value: "week", label: "Due this week" },
                { value: "none", label: "Not scheduled" },
              ]}
            />
            <FilterSelect
              label="Source"
              value={q.getList("source")[0] ?? ""}
              onChange={(v) => q.set({ source: v })}
              options={CONTENT_SOURCES.map((s) => ({ value: s, label: s.charAt(0) + s.slice(1).toLowerCase() }))}
            />
            <FilterSelect
              label="Tag"
              value={p.get("tag") ?? ""}
              onChange={(v) => q.set({ tag: v })}
              options={facets.tags.map((t) => ({ value: t, label: t }))}
            />
            <FilterSelect
              label="Collection"
              value={p.get("collection") ?? ""}
              onChange={(v) => q.set({ collection: v })}
              options={facets.collections.map((c) => ({ value: c.name, label: `${c.name} (${c.count})` }))}
            />
            <FilterSelect
              label="Recognition"
              value={p.get("recognition") ?? ""}
              onChange={(v) => q.set({ recognition: v })}
              options={[
                { value: "low", label: "Low (<75%)" },
                { value: "high", label: "High (≥90%)" },
              ]}
            />
            <FilterSelect
              label="Production"
              value={p.get("production") ?? ""}
              onChange={(v) => q.set({ production: v })}
              options={[
                { value: "low", label: "Low (<75%)" },
                { value: "high", label: "High (≥90%)" },
              ]}
            />
            <FilterSelect
              label="FSRS difficulty"
              value={p.get("minDifficulty") ?? ""}
              onChange={(v) => q.set({ minDifficulty: v })}
              options={[
                { value: "7", label: "Hard (≥7)" },
                { value: "5", label: "Medium+ (≥5)" },
              ]}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-[12.5px]">Min accuracy %</Label>
              <Input
                type="number"
                min={0}
                max={100}
                defaultValue={p.get("minAccuracy") ?? ""}
                onBlur={(e) => q.set({ minAccuracy: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-[12.5px]">Max accuracy %</Label>
              <Input
                type="number"
                min={0}
                max={100}
                defaultValue={p.get("maxAccuracy") ?? ""}
                onBlur={(e) => q.set({ maxAccuracy: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-[12.5px]">Created from</Label>
              <Input type="date" defaultValue={p.get("createdFrom") ?? ""} onChange={(e) => q.set({ createdFrom: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-[12.5px]">Created to</Label>
              <Input type="date" defaultValue={p.get("createdTo") ?? ""} onChange={(e) => q.set({ createdTo: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-[12.5px]">Last review from</Label>
              <Input type="date" defaultValue={p.get("reviewedFrom") ?? ""} onChange={(e) => q.set({ reviewedFrom: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-[12.5px]">Last review to</Label>
              <Input type="date" defaultValue={p.get("reviewedTo") ?? ""} onChange={(e) => q.set({ reviewedTo: e.target.value })} />
            </div>
          </div>
          <div className="space-y-3">
            {[
              { key: "favorite", label: "Favorites only" },
              { key: "weak", label: "Weak words only" },
              { key: "includeArchived", label: "Include archived" },
            ].map((s) => (
              <div key={s.key} className="flex items-center justify-between">
                <Label htmlFor={`f-${s.key}`}>{s.label}</Label>
                <Switch
                  id={`f-${s.key}`}
                  checked={p.get(s.key) === "true"}
                  onCheckedChange={(v) => q.set({ [s.key]: v ? "true" : null })}
                />
              </div>
            ))}
          </div>
        </div>
        <SheetFooter>
          <Button
            variant="outline"
            onClick={() =>
              q.set(Object.fromEntries([...p.keys()].filter((k) => !["view", "sort", "order"].includes(k)).map((k) => [k, null])))
            }
          >
            Clear all filters
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

function BulkSelect({
  label,
  disabled,
  options,
  onPick,
}: {
  label: string;
  disabled: boolean;
  options: { value: string; label: string }[];
  onPick: (value: string) => void;
}) {
  return (
    <Select value="" onValueChange={onPick} disabled={disabled}>
      <SelectTrigger size="sm" className="h-7 w-auto min-w-28 text-[13px]" aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function BulkBar({
  ids,
  onDone,
  facets,
  activeCollection,
  canEditContent,
  includesShared,
}: {
  ids: string[];
  onDone: () => void;
  facets: Facets;
  activeCollection: Facets["collections"][number] | null;
  /** Every selected entry is editable by the viewer (shared entries are admin-only). */
  canEditContent: boolean;
  /** The selection contains shared library entries (only admins can select those for deletion). */
  includesShared: boolean;
}) {
  const prefs = usePreferences();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [tag, setTag] = useState("");
  const [enrich, setEnrich] = useState<{ done: number; total: number } | null>(null);

  const run = async (label: string, body: Record<string, unknown>, url = "/api/vocabulary/bulk", method = "POST") => {
    setBusy(label);
    try {
      await api(url, { method, body: url === "/api/vocabulary/bulk" ? { ids, ...body } : body });
      toast.success(`${label}: ${ids.length} entr${ids.length === 1 ? "y" : "ies"}`);
      onDone();
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const bulkEnrich = async () => {
    setEnrich({ done: 0, total: ids.length });
    let ok = 0;
    let unchanged = 0;
    for (const [i, id] of ids.entries()) {
      try {
        const r = await api<{ skipped?: boolean }>(`/api/vocabulary/${id}/enrich`, { method: "POST", body: { autoSave: true } });
        if (r.skipped) unchanged++;
        else ok++;
      } catch (e) {
        toast.error(errorMessage(e));
        // Stop when no further entry can succeed either (no AI access, AI off, budget used up).
        if (e instanceof ApiError && ["AI_NOT_ALLOWED", "AI_DISABLED", "AI_BUDGET_EXCEEDED"].includes(e.code)) break;
        if (/budget/i.test(errorMessage(e))) break;
      }
      setEnrich({ done: i + 1, total: ids.length });
    }
    toast.success(`AI filled missing information in ${ok} of ${ids.length} entries`, {
      description: `${unchanged ? `${unchanged} had nothing to fill. ` : ""}Existing content and your edits were kept. AI content is marked unverified.`,
    });
    setEnrich(null);
    onDone();
    router.refresh();
  };

  return (
    <div className="bg-card/95 sticky top-14 z-20 mb-3 flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 shadow-sm backdrop-blur md:top-2">
      <span className="text-[13px] font-medium">{ids.length} selected</span>
      <Button size="sm" variant="ghost" onClick={onDone}>
        <X /> Clear
      </Button>
      <div className="bg-border mx-1 h-5 w-px" />
      <Button
        size="sm"
        variant="outline"
        disabled={!!busy}
        onClick={() => run("Added to learning queue", { action: "update", queue: true })}
      >
        <ListPlus /> Learn soon
      </Button>
      <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run("Favorited", { action: "update", favorite: true })}>
        <Star /> Favorite
      </Button>
      {canEditContent && (
        <>
          <BulkSelect
            label="Set CEFR"
            disabled={!!busy}
            options={[...CEFR_LEVELS.map((l) => ({ value: l, label: `CEFR ${l}` })), { value: "__none", label: "Clear CEFR" }]}
            onPick={(v) => run(v === "__none" ? "CEFR cleared" : `CEFR set to ${v}`, { action: "update", cefr: v === "__none" ? null : v })}
          />
          <BulkSelect
            label="Set category"
            disabled={!!busy}
            options={[
              ...ROADMAP_CATEGORIES.map((c) => ({ value: c, label: ROADMAP_CATEGORY_DEFAULTS[c].name })),
              { value: "__none", label: "No category" },
            ]}
            onPick={(v) =>
              run(
                v === "__none"
                  ? "Category cleared"
                  : `Category set to ${ROADMAP_CATEGORY_DEFAULTS[v as (typeof ROADMAP_CATEGORIES)[number]].name}`,
                {
                  action: "update",
                  category: v === "__none" ? null : v,
                },
              )
            }
          />
          <BulkSelect
            label="Set priority"
            disabled={!!busy}
            options={[5, 4, 3, 2, 1].map((n) => ({
              value: String(n),
              label: `Priority ${n}${n === 5 ? " (essential)" : n === 1 ? " (low)" : ""}`,
            }))}
            onPick={(v) => run(`Priority set to ${v}`, { action: "update", priority: Number(v) })}
          />
        </>
      )}
      <div className="flex items-center gap-1">
        <Input
          value={tag}
          onChange={(e) => setTag(e.target.value)}
          placeholder={canEditContent ? "tag or collection" : "collection"}
          className="h-7 w-36 text-[13px]"
          list="bulk-collections"
        />
        <datalist id="bulk-collections">
          {facets.collections.map((c) => (
            <option key={c.name} value={c.name} />
          ))}
        </datalist>
        {canEditContent && (
          <Button
            size="sm"
            variant="outline"
            disabled={!tag.trim() || !!busy}
            onClick={() => run(`Tagged "${tag}"`, { action: "update", addTags: [tag.trim()] })}
          >
            <Tag /> Tag
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={!tag.trim() || !!busy}
          onClick={() => run(`Added to "${tag}"`, { action: "update", addToCollection: tag.trim() })}
        >
          Collection
        </Button>
      </div>
      {activeCollection && (
        <Button
          size="sm"
          variant="outline"
          disabled={!!busy}
          onClick={() =>
            run(
              `Removed from "${activeCollection.name}"`,
              { vocabularyIds: ids },
              `/api/collections/${activeCollection.id}/items`,
              "DELETE",
            )
          }
        >
          <FolderMinus /> Remove from collection
        </Button>
      )}
      <Button size="sm" variant="outline" asChild>
        <a href={`/api/export?format=json&ids=${ids.join(",")}`}>
          <Download /> Export
        </a>
      </Button>
      {canEditContent && (
        <>
          {prefs.aiEnabled && (
            <Button size="sm" variant="outline" disabled={!!busy || !!enrich} onClick={bulkEnrich}>
              {enrich ? <Loader2 className="animate-spin" /> : <Sparkles />} {enrich ? `AI ${enrich.done}/${enrich.total}` : "AI complete"}
            </Button>
          )}
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run("Archived", { action: "archive" })}>
            <Archive /> Archive
          </Button>
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run("Restored", { action: "restore" })}>
            <ArchiveRestore /> Restore
          </Button>
          <Button size="sm" variant="destructive" disabled={!!busy} onClick={() => setConfirmDelete(true)}>
            <Trash2 /> Delete
          </Button>
        </>
      )}
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete {ids.length} entr{ids.length === 1 ? "y" : "ies"} permanently?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This removes the vocabulary, its cards, review history and practice history.{" "}
              {includesShared
                ? "Shared words that anyone else has learned or saved (favourite, notes, collections, practice) cannot be deleted: archive them instead. The safety backup saved first covers your own data only, not the shared words."
                : "A safety backup of your data is saved first."}{" "}
              Archiving is the reversible alternative.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive hover:bg-destructive/90 text-white"
              onClick={() => run("Deleted", { action: "delete" })}
            >
              Delete permanently
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function CollectionBar({ collection, onCleared }: { collection: Facets["collections"][number]; onCleared: () => void }) {
  const router = useRouter();
  const q = useQueryState();
  const [renameOpen, setRenameOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [name, setName] = useState(collection.name);
  const [description, setDescription] = useState(collection.description ?? "");
  const [busy, setBusy] = useState(false);

  const rename = async () => {
    setBusy(true);
    try {
      await api(`/api/collections/${collection.id}`, {
        method: "PATCH",
        body: { name: name.trim(), description: description.trim() || null },
      });
      toast.success("Collection updated");
      setRenameOpen(false);
      if (name.trim() !== collection.name) q.set({ collection: name.trim() });
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await api(`/api/collections/${collection.id}`, { method: "DELETE" });
      toast.success(`Collection "${collection.name}" deleted`, { description: "Its vocabulary entries are still in your library." });
      onCleared();
      q.set({ collection: null });
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-muted/50 mb-3 flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2">
      <FolderOpen className="text-muted-foreground size-4" />
      <div className="min-w-0 flex-1">
        <div className="text-[13.5px] font-medium">
          Collection: {collection.name}{" "}
          <span className="text-muted-foreground font-normal">
            · {collection.count} entr{collection.count === 1 ? "y" : "ies"}
          </span>
        </div>
        {collection.description && <div className="text-muted-foreground truncate text-[12.5px]">{collection.description}</div>}
      </div>
      <Button
        size="sm"
        variant="outline"
        onClick={() => (setName(collection.name), setDescription(collection.description ?? ""), setRenameOpen(true))}
      >
        <Pencil /> Rename
      </Button>
      <Button size="sm" variant="outline" className="text-destructive" onClick={() => setConfirmDelete(true)}>
        <Trash2 /> Delete collection
      </Button>
      <Button size="sm" variant="ghost" onClick={() => q.set({ collection: null })}>
        <X /> Show all
      </Button>
      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit collection</DialogTitle>
            <DialogDescription>Rename the collection or change its description.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="collection-name">Name</Label>
              <Input id="collection-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="collection-description">Description (optional)</Label>
              <Input id="collection-description" value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRenameOpen(false)}>
              Cancel
            </Button>
            <Button onClick={rename} disabled={busy || !name.trim()}>
              {busy ? <Loader2 className="animate-spin" /> : null} Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete the collection “{collection.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              The collection is removed. Its {collection.count} vocabulary entr{collection.count === 1 ? "y stays" : "ies stay"} in your
              library with all learning history.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive hover:bg-destructive/90 text-white" onClick={remove} disabled={busy}>
              Delete collection
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export function LibraryView({ list, facets, view }: { list: ListData; facets: Facets; view: "list" | "grid" }) {
  const prefs = usePreferences();
  const q = useQueryState();
  const [search, setSearch] = useState(q.params.get("q") ?? "");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const sortValue = `${q.params.get("sort") ?? "updatedAt"}:${q.params.get("order") ?? "desc"}`;

  useEffect(() => {
    const t = setTimeout(() => {
      if ((q.params.get("q") ?? "") !== search) q.set({ q: search });
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- debounce on input only
  }, [search]);

  const allSelected = list.items.length > 0 && list.items.every((i) => selected.has(i.id));
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const ids = useMemo(() => [...selected], [selected]);
  // Entries selected on another page are unknown here: content actions then stay hidden.
  const canEditSelection = useMemo(() => {
    const editable = new Set(list.items.filter((i) => i.canEdit).map((i) => i.id));
    return ids.every((id) => editable.has(id));
  }, [ids, list.items]);
  const selectionIncludesShared = useMemo(() => {
    const shared = new Set(list.items.filter((i) => i.ownership === "shared").map((i) => i.id));
    return ids.some((id) => shared.has(id));
  }, [ids, list.items]);
  const activeCollection = facets.collections.find((c) => c.name === q.params.get("collection")) ?? null;

  return (
    <div>
      <div className="mb-4 flex flex-col gap-2 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search English, Vietnamese meaning, definition or notes…"
            className="h-9 pl-9"
            aria-label="Search vocabulary"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <FiltersSheet facets={facets} />
          <Select
            value={sortValue}
            onValueChange={(v) => {
              const [sort, order] = v.split(":");
              q.set({ sort, order });
            }}
          >
            <SelectTrigger className="w-44" aria-label="Sort">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORTS.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex rounded-lg border p-0.5" role="group" aria-label="View">
            <Button
              size="icon-sm"
              variant={view === "list" ? "secondary" : "ghost"}
              aria-label="List view"
              aria-pressed={view === "list"}
              onClick={() => q.set({ view: null }, false)}
            >
              <List />
            </Button>
            <Button
              size="icon-sm"
              variant={view === "grid" ? "secondary" : "ghost"}
              aria-label="Grid view"
              aria-pressed={view === "grid"}
              onClick={() => q.set({ view: "grid" }, false)}
            >
              <LayoutGrid />
            </Button>
          </div>
          <Button variant="ghost" size="icon-sm" asChild aria-label="Export CSV" title="Export all as CSV">
            <a href="/api/export?format=csv">
              <Download />
            </a>
          </Button>
        </div>
      </div>

      {activeCollection && (
        <CollectionBar key={activeCollection.id} collection={activeCollection} onCleared={() => setSelected(new Set())} />
      )}
      {q.params.get("collection") && !activeCollection && (
        <div className="bg-muted/50 text-muted-foreground mb-3 flex items-center gap-2 rounded-xl border px-3 py-2 text-[13px]">
          The collection “{q.params.get("collection")}” no longer exists.
          <Button size="sm" variant="ghost" onClick={() => q.set({ collection: null })}>
            <X /> Show all
          </Button>
        </div>
      )}
      {ids.length > 0 && (
        <BulkBar
          ids={ids}
          facets={facets}
          activeCollection={activeCollection}
          canEditContent={canEditSelection}
          includesShared={selectionIncludesShared}
          onDone={() => setSelected(new Set())}
        />
      )}

      <div className={cn("transition-opacity", q.pending && "opacity-60")}>
        {list.items.length === 0 ? (
          <EmptyState
            icon={Search}
            title="No vocabulary matches"
            description="Try removing some filters, or add new words."
            action={
              <Button asChild size="sm">
                <Link href="/library/new">New entry</Link>
              </Button>
            }
          />
        ) : view === "list" ? (
          <div className="bg-card overflow-hidden rounded-2xl border">
            <table className="w-full text-[13.5px]">
              <thead className="bg-muted/40 text-muted-foreground border-b text-left text-[12px]">
                <tr>
                  <th className="w-10 px-3 py-2.5">
                    <Checkbox
                      checked={allSelected}
                      onCheckedChange={(v) => setSelected(v ? new Set(list.items.map((i) => i.id)) : new Set())}
                      aria-label="Select all on this page"
                    />
                  </th>
                  <th className="px-2 py-2.5 font-medium">Vocabulary</th>
                  <th className="hidden px-2 py-2.5 font-medium md:table-cell">Meaning</th>
                  <th className="hidden px-2 py-2.5 font-medium lg:table-cell">Learning</th>
                  <th className="hidden px-2 py-2.5 font-medium sm:table-cell">Content</th>
                  <th className="hidden px-2 py-2.5 font-medium xl:table-cell">Next review</th>
                </tr>
              </thead>
              <tbody>
                {list.items.map((r) => (
                  <tr key={r.id} className={cn("hover:bg-muted/40 border-b last:border-0", selected.has(r.id) && "bg-accent/50")}>
                    <td className="px-3 py-2.5 align-top">
                      <Checkbox checked={selected.has(r.id)} onCheckedChange={() => toggle(r.id)} aria-label={`Select ${r.headword}`} />
                    </td>
                    <td className="px-2 py-2.5 align-top">
                      <Link href={`/library/${r.id}`} className="group block">
                        <span className="flex items-center gap-2">
                          <span className="headword group-hover:text-primary text-[17px] font-medium">{r.headword}</span>
                          {r.isFavorite && <Heart className="fill-status-weak text-status-weak size-3.5" aria-label="Favorite" />}
                          <CefrBadge cefr={r.cefr} estimated={r.cefrEstimated} />
                          {r.ownership === "private" && (
                            <span className="text-muted-foreground rounded-md border px-1.5 text-[11px] leading-5">Private</span>
                          )}
                          {r.hidden && <EyeOff className="text-muted-foreground size-3.5" aria-label="Hidden from your learning" />}
                        </span>
                        <span className="text-muted-foreground mt-0.5 block text-[12px]">
                          {r.partOfSpeech ? posLabel(r.partOfSpeech).en : VOCAB_TYPE_LABELS[r.type as keyof typeof VOCAB_TYPE_LABELS]?.en}
                          {r.topic ? ` · ${r.topic}` : ""}
                          {r.ipa ? <span className="font-ipa"> · {r.ipa}</span> : null}
                        </span>
                        <span className="text-muted-foreground mt-1 block text-[12.5px] md:hidden" lang="vi">
                          {r.meaningVi}
                        </span>
                      </Link>
                    </td>
                    <td className="text-muted-foreground hidden max-w-[320px] px-2 py-2.5 align-top md:table-cell" lang="vi">
                      <span className="line-clamp-2">{r.meaningVi || "—"}</span>
                    </td>
                    <td className="hidden px-2 py-2.5 align-top lg:table-cell">
                      <LearningStatusBadge status={r.learningStatus} weak={r.isWeak} />
                      {r.recognitionAccuracy !== null && (
                        <div className="text-muted-foreground tabular mt-1 text-[11.5px]">
                          rec {Math.round(r.recognitionAccuracy * 100)}% · prod{" "}
                          {r.productionAccuracy !== null ? `${Math.round(r.productionAccuracy * 100)}%` : "—"}
                        </div>
                      )}
                    </td>
                    <td className="hidden px-2 py-2.5 align-top sm:table-cell">
                      <ContentStatusBadge status={r.contentStatus} />
                      <div className="mt-1">
                        <CompletenessBar score={r.completenessScore} />
                      </div>
                    </td>
                    <td className="text-muted-foreground tabular hidden px-2 py-2.5 align-top text-[12.5px] xl:table-cell">
                      {formatDate(r.nextDueAt, prefs.timezone, { day: "numeric", month: "short" })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {list.items.map((r) => (
              <div
                key={r.id}
                className={cn(
                  "group bg-card relative rounded-2xl border p-4 transition-shadow hover:shadow-md",
                  selected.has(r.id) && "ring-primary/40 ring-2",
                )}
              >
                <Checkbox
                  className="absolute top-3 right-3"
                  checked={selected.has(r.id)}
                  onCheckedChange={() => toggle(r.id)}
                  aria-label={`Select ${r.headword}`}
                />
                <Link href={`/library/${r.id}`} className="block">
                  <div className="flex items-center gap-2 pr-6">
                    <CefrBadge cefr={r.cefr} estimated={r.cefrEstimated} />
                    <span className="text-muted-foreground truncate text-[12px]">{r.topic}</span>
                  </div>
                  <div className="headword group-hover:text-primary mt-2 text-2xl font-medium break-words">{r.headword}</div>
                  {r.ipa && <div className="font-ipa text-muted-foreground text-[13px]">{r.ipa}</div>}
                  <p className="text-muted-foreground mt-2 line-clamp-2 min-h-[2.6em] text-[13.5px]" lang="vi">
                    {r.meaningVi || "No meaning yet"}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    <LearningStatusBadge status={r.learningStatus} weak={r.isWeak} />
                    <ContentStatusBadge status={r.contentStatus} score={r.completenessScore} />
                  </div>
                </Link>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="text-muted-foreground mt-4 flex items-center justify-between text-[13px]">
        <span className="tabular">
          {list.total === 0 ? "0" : `${(list.page - 1) * list.pageSize + 1}–${Math.min(list.total, list.page * list.pageSize)}`} of{" "}
          {list.total}
        </span>
        <div className="flex items-center gap-1">
          <Button size="sm" variant="outline" disabled={list.page <= 1} onClick={() => q.set({ page: String(list.page - 1) }, false)}>
            <ChevronLeft /> Prev
          </Button>
          <span className="tabular px-2">
            {list.page} / {list.pages}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={list.page >= list.pages}
            onClick={() => q.set({ page: String(list.page + 1) }, false)}
          >
            Next <ChevronRight />
          </Button>
        </div>
      </div>
    </div>
  );
}
