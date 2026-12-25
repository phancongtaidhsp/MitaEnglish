"use client";

import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  BookMarked,
  Briefcase,
  CircleAlert,
  GraduationCap,
  Lightbulb,
  Link2,
  ListPlus,
  Loader2,
  Mic,
  NotebookPen,
  PenLine,
  Plus,
  Shuffle,
  Sparkles,
  Split,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { usePreferences } from "@/components/preferences";
import { api, errorMessage } from "@/lib/client/api";
import { FORMALITY_LABELS, VOCAB_TYPE_LABELS, type ExampleKind } from "@/lib/vocabulary/constants";
import { normalizedKey, type Sense } from "@/lib/vocabulary/schema";
import type { VocabularyView } from "@/server/vocabulary/queries";
import { AudioButton, CefrBadge, ExampleLine, hasLongWord, Highlighted, PosLabel, PronunciationRow, posLabel } from "./primitives";

export type ViewMode = "learn" | "detail" | "reveal";

function phraseHighlights(phrase: string, lemma: string): string[] {
  const words = phrase.split(/\s+/);
  const tokens = lemma
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  return words.filter((w) => {
    const lw = w.toLowerCase().replace(/[^a-z'-]/g, "");
    return tokens.some((t) => (t.length <= 3 ? lw === t : lw.startsWith(t.slice(0, Math.max(3, t.length - 2)))));
  });
}

function SectionTitle({
  n,
  icon: Icon,
  children,
  aside,
}: {
  n?: number;
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
  aside?: React.ReactNode;
}) {
  return (
    <div className="mb-2.5 flex items-center gap-2">
      <Icon className="text-primary size-4" aria-hidden />
      <h3 className="text-muted-foreground text-[13px] font-semibold tracking-wide uppercase">
        {children}
        {n !== undefined && <span className="sr-only"> (section {n})</span>}
      </h3>
      {aside && <div className="ml-auto">{aside}</div>}
    </div>
  );
}

async function quickAdd(
  headword: string,
  extra: { meaningVi?: string; example?: string; exampleVi?: string; queue: boolean },
  navigate: (href: string) => void,
) {
  try {
    const r = await api<{ id: string; status: string; existed: boolean; queued?: boolean }>("/api/vocabulary/quick-add", {
      method: "POST",
      body: { headword, ...extra },
    });
    toast.success(
      r.existed
        ? (r.queued ?? extra.queue)
          ? `"${headword}" is in your library and was added to the learning queue`
          : `"${headword}" is already in your library`
        : extra.queue
          ? `"${headword}" added to the library and learning queue`
          : `"${headword}" added to the library`,
      {
        description:
          !r.existed && r.status !== "READY"
            ? "Saved as an incomplete entry. Complete it (manually or with AI) before it can be learned."
            : undefined,
        action: { label: "Open", onClick: () => navigate(`/library/${r.id}`) },
      },
    );
  } catch (e) {
    toast.error(errorMessage(e));
  }
}

function SynonymChip({ syn, view }: { syn: Sense["synonyms"][number]; view: VocabularyView }) {
  const router = useRouter();
  const link = view.links[normalizedKey(syn.word)];
  const [busy, setBusy] = useState(false);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="bg-background hover:border-primary/40 hover:bg-accent focus-visible:ring-ring inline-flex items-center gap-1 rounded-full border px-3 py-1 text-[14px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
        >
          {syn.word}
          {link && <Link2 className="text-primary size-3" aria-label="in your library" />}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80" align="start">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="font-semibold">{syn.word}</div>
            <div className="text-muted-foreground text-[13px]">
              {syn.partOfSpeech ? `${posLabel(syn.partOfSpeech).en} · ` : ""}
              {syn.meaningVi}
            </div>
          </div>
          <AudioButton text={syn.word} />
        </div>
        <p className="mt-2 text-[13.5px] leading-relaxed">{syn.note}</p>
        <p className="bg-muted mt-2 rounded-lg px-2.5 py-2 text-[13.5px] italic">
          <Highlighted text={syn.example} highlights={[syn.word]} />
        </p>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {link ? (
            <Button asChild size="sm" variant="outline">
              <Link href={`/library/${link.id}`}>
                <ArrowUpRight /> View details
              </Link>
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await quickAdd(syn.word, { meaningVi: syn.meaningVi, example: syn.example, queue: false }, router.push);
                setBusy(false);
              }}
            >
              {busy ? <Loader2 className="animate-spin" /> : <Plus />} Add to library
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await quickAdd(syn.word, { meaningVi: syn.meaningVi, example: syn.example, queue: true }, router.push);
              setBusy(false);
            }}
          >
            <ListPlus /> Learn soon
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ExampleGroup({
  kind,
  title,
  icon,
  examples,
  defaultShowVi,
  n,
}: {
  kind: ExampleKind;
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  examples: Sense["examples"];
  defaultShowVi: boolean;
  n?: number;
}) {
  const list = examples.filter((e) => e.kind === kind);
  if (!list.length) return null;
  return (
    <section>
      <SectionTitle n={n} icon={icon}>
        {title}
      </SectionTitle>
      <div className="grid gap-2">
        {list.map((e, i) => (
          <ExampleLine key={i} en={e.en} vi={e.vi} highlights={e.highlights} context={e.context} defaultShowVi={defaultShowVi} />
        ))}
      </div>
    </section>
  );
}

function GrammarDetails({ sense }: { sense: Sense }) {
  const g = sense.grammar;
  const parts: string[] = [];
  if (g.verbForms) {
    const vf = g.verbForms;
    parts.push(
      `${vf.thirdPerson} · ${vf.pastSimple} · ${vf.pastParticiple} · ${vf.presentParticiple}${vf.irregular ? " (irregular)" : ""}`,
    );
  }
  if (g.plural) parts.push(`Plural: ${g.plural}`);
  if (g.comparative || g.superlative) parts.push([g.comparative, g.superlative].filter(Boolean).join(" · "));
  if (g.prepositions.length) parts.push(`With: ${g.prepositions.join(", ")}`);
  if (!parts.length && !g.notesVi) return null;
  return (
    <div className="text-muted-foreground mt-2 space-y-1 text-[13.5px]">
      {parts.map((p, i) => (
        <p key={i}>{p}</p>
      ))}
      {g.notesVi && <p className="text-foreground/80">{g.notesVi}</p>}
    </div>
  );
}

function SenseContent({ sense, view, defaultShowVi }: { sense: Sense; view: VocabularyView; defaultShowVi: boolean }) {
  const router = useRouter();
  const doc = view.doc;
  const [busyPhrase, setBusyPhrase] = useState<string | null>(null);
  return (
    <div className="space-y-7">
      {/* 4–6: part of speech, Vietnamese meaning, English definition */}
      <section aria-label="Meaning">
        <PosLabel pos={sense.partOfSpeech} grammar={sense.grammar} />
        <GrammarDetails sense={sense} />
        <p className="mt-4 text-xl leading-snug font-medium text-pretty sm:text-[22px]" lang="vi">
          {sense.meaningVi}
        </p>
        {sense.senseNoteVi && (
          <p className="text-muted-foreground mt-1.5 text-[14.5px] leading-relaxed" lang="vi">
            {sense.senseNoteVi}
          </p>
        )}
        <div className="bg-muted/60 mt-4 flex items-start gap-2 rounded-xl px-3.5 py-3">
          <span className="text-muted-foreground mt-0.5 text-[11px] font-semibold tracking-wide uppercase">EN</span>
          <p className="flex-1 text-[15.5px] leading-relaxed">{sense.definitionEn}</p>
          <AudioButton text={sense.definitionEn} label="Play definition" />
        </div>
      </section>

      {/* 7: synonyms */}
      {(sense.synonyms.length > 0 || sense.synonymException) && (
        <section>
          <SectionTitle n={7} icon={Shuffle}>
            Synonyms
          </SectionTitle>
          <div className="flex flex-wrap gap-2">
            {sense.synonyms.map((s) => (
              <SynonymChip key={s.word} syn={s} view={view} />
            ))}
          </div>
          <ul className="mt-3 grid gap-1.5 text-[13.5px] sm:grid-cols-2">
            {sense.synonyms.map((s) => (
              <li key={s.word} className="text-muted-foreground leading-relaxed">
                <span className="text-foreground font-medium">{s.word}</span> ({s.meaningVi}) — {s.note}
              </li>
            ))}
          </ul>
          {sense.synonymException && (
            <p className="text-muted-foreground mt-2 flex gap-1.5 text-[13px]">
              <CircleAlert className="mt-0.5 size-3.5 shrink-0" /> {sense.synonymException}
            </p>
          )}
        </section>
      )}

      {/* 8: collocations */}
      {(sense.collocations.length > 0 || sense.collocationException) && (
        <section>
          <SectionTitle n={8} icon={Link2}>
            Collocations
          </SectionTitle>
          <div className="grid gap-2">
            {sense.collocations.map((c) => (
              <div key={c.phrase} className="bg-background/60 rounded-xl border px-3.5 py-3">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-[15.5px] font-semibold">
                    <Highlighted text={c.phrase} highlights={phraseHighlights(c.phrase, doc.lemma || doc.headword)} />
                  </span>
                  <span className="text-muted-foreground text-[14px]" lang="vi">
                    {c.meaningVi}
                  </span>
                  <div className="ml-auto flex items-center">
                    <AudioButton text={c.phrase} label="Play collocation" />
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="text-muted-foreground"
                      aria-label={`Add "${c.phrase}" to the learning queue`}
                      title="Add to learning queue"
                      disabled={busyPhrase === c.phrase}
                      onClick={async () => {
                        setBusyPhrase(c.phrase);
                        await quickAdd(
                          c.phrase,
                          { meaningVi: c.meaningVi, example: c.example, exampleVi: c.exampleVi, queue: true },
                          router.push,
                        );
                        setBusyPhrase(null);
                      }}
                    >
                      {busyPhrase === c.phrase ? <Loader2 className="animate-spin" /> : <ListPlus />}
                    </Button>
                  </div>
                </div>
                <ExampleLine
                  className="mt-2 border-0 bg-transparent p-0"
                  en={c.example}
                  vi={c.exampleVi}
                  highlights={c.highlights}
                  defaultShowVi={defaultShowVi}
                />
              </div>
            ))}
          </div>
          {sense.collocationException && (
            <p className="text-muted-foreground mt-2 flex gap-1.5 text-[13px]">
              <CircleAlert className="mt-0.5 size-3.5 shrink-0" /> {sense.collocationException}
            </p>
          )}
        </section>
      )}

      {/* 9–11: examples */}
      <ExampleGroup
        n={9}
        kind="WORKPLACE"
        title="Workplace examples"
        icon={Briefcase}
        examples={sense.examples}
        defaultShowVi={defaultShowVi}
      />
      <ExampleGroup
        n={10}
        kind="IELTS_SPEAKING"
        title="IELTS Speaking"
        icon={Mic}
        examples={sense.examples}
        defaultShowVi={defaultShowVi}
      />
      <ExampleGroup
        n={11}
        kind="IELTS_WRITING"
        title="IELTS Writing Task 2"
        icon={GraduationCap}
        examples={sense.examples}
        defaultShowVi={defaultShowVi}
      />
    </div>
  );
}

function NotesEditor({ view }: { view: VocabularyView }) {
  const [value, setValue] = useState(view.personalNotes ?? "");
  const [saved, setSaved] = useState(view.personalNotes ?? "");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (value === saved) return;
    setBusy(true);
    try {
      await api(`/api/vocabulary/${view.id}/actions`, { method: "POST", body: { action: "notes", value: value || null } });
      setSaved(value);
      toast.success("Notes saved");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <Textarea
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
        placeholder="Your own notes, mnemonics or example sentences…"
        rows={3}
        aria-label="Personal notes"
      />
      <div className="text-muted-foreground flex items-center justify-end gap-2 text-[12px]">
        {busy ? "Saving…" : value === saved ? "Saved" : "Unsaved changes"}
        <Button size="xs" variant="outline" onClick={save} disabled={busy || value === saved}>
          Save notes
        </Button>
      </div>
    </div>
  );
}

function AdditionalInfo({ view, sense, defaultShowVi }: { view: VocabularyView; sense: Sense; defaultShowVi: boolean }) {
  const d = view.doc;
  const daily = sense.examples.filter((e) => e.kind === "DAILY" || e.kind === "GENERAL");
  const items: {
    key: string;
    title: string;
    icon: React.ComponentType<{ className?: string }>;
    content: React.ReactNode;
    show: boolean;
  }[] = [
    {
      key: "mistakes",
      title: "Common mistakes",
      icon: CircleAlert,
      show: d.commonMistakes.length > 0,
      content: (
        <div className="grid gap-3">
          {d.commonMistakes.map((m, i) => (
            <div key={i} className="rounded-xl border px-3.5 py-3 text-[14px]">
              <p>
                <span className="bg-destructive/10 text-destructive mr-1.5 rounded px-1.5 py-0.5 text-[11px] font-semibold">
                  ✗ Incorrect
                </span>
                <span className="text-muted-foreground decoration-destructive/40 line-through">{m.incorrect}</span>
              </p>
              <p className="mt-1.5">
                <span className="bg-success/12 text-success mr-1.5 rounded px-1.5 py-0.5 text-[11px] font-semibold">✓ Correct</span>
                {m.correct}
              </p>
              <p className="text-muted-foreground mt-2" lang="vi">
                {m.explanationVi}
              </p>
            </div>
          ))}
        </div>
      ),
    },
    {
      key: "daily",
      title: "Daily conversation",
      icon: Sparkles,
      show: daily.length > 0,
      content: (
        <div className="grid gap-2">
          {daily.map((e, i) => (
            <ExampleLine key={i} en={e.en} vi={e.vi} highlights={e.highlights} context={e.context} defaultShowVi={defaultShowVi} />
          ))}
        </div>
      ),
    },
    {
      key: "family",
      title: "Word family",
      icon: Split,
      show: d.wordFamily.length > 0,
      content: (
        <ul className="grid gap-1.5 sm:grid-cols-2">
          {d.wordFamily.map((w) => (
            <li key={w.word + w.partOfSpeech} className="flex flex-wrap items-center gap-x-2 rounded-lg border px-3 py-2 text-[14px]">
              <span className="font-medium">{w.word}</span>
              <span className="text-muted-foreground">{posLabel(w.partOfSpeech).en}</span>
              {w.meaningVi && <span className="text-muted-foreground sm:ml-auto sm:text-right">{w.meaningVi}</span>}
            </li>
          ))}
        </ul>
      ),
    },
    {
      key: "patterns",
      title: "Grammar patterns",
      icon: PenLine,
      show: d.grammarPatterns.length > 0,
      content: (
        <div className="grid gap-2.5">
          {d.grammarPatterns.map((g, i) => (
            <div key={i} className="text-[14px]">
              <p className="font-medium">{g.pattern}</p>
              <p className="text-muted-foreground mt-0.5">
                {g.example}
                {g.exampleVi && (
                  <span className="block text-[13px]" lang="vi">
                    {g.exampleVi}
                  </span>
                )}
              </p>
            </div>
          ))}
        </div>
      ),
    },
    {
      key: "antonyms",
      title: "Antonyms",
      icon: Shuffle,
      show: sense.antonyms.length > 0,
      content: (
        <ul className="grid gap-1.5">
          {sense.antonyms.map((a) => (
            <li key={a.word} className="text-[14px]">
              <span className="font-medium">{a.word}</span>{" "}
              <span className="text-muted-foreground">
                ({a.meaningVi}){a.note ? ` — ${a.note}` : ""}
              </span>
            </li>
          ))}
        </ul>
      ),
    },
    {
      key: "confused",
      title: "Frequently confused",
      icon: CircleAlert,
      show: d.confusedWith.length > 0,
      content: (
        <div className="grid gap-2.5">
          {d.confusedWith.map((c) => {
            const link = view.links[normalizedKey(c.word)];
            return (
              <div key={c.word} className="text-[14px]">
                <p className="font-medium">
                  {link ? (
                    <Link className="text-primary underline-offset-4 hover:underline" href={`/library/${link.id}`}>
                      {c.word}
                    </Link>
                  ) : (
                    c.word
                  )}
                </p>
                <p className="text-muted-foreground mt-0.5" lang="vi">
                  {c.explanationVi}
                </p>
                {c.example && <p className="mt-0.5 italic">{c.example}</p>}
              </div>
            );
          })}
        </div>
      ),
    },
    {
      key: "register",
      title: "Formality & British/American usage",
      icon: BookMarked,
      show: !!(d.formality || d.registerNote || d.ukUsNote),
      content: (
        <div className="space-y-2 text-[14px]">
          {d.formality && <p className="font-medium">{FORMALITY_LABELS[d.formality]}</p>}
          {d.registerNote && <p className="text-muted-foreground">{d.registerNote}</p>}
          {d.ukUsNote && (
            <p>
              <span className="bg-muted mr-1.5 rounded px-1.5 py-0.5 text-[11px] font-semibold">UK / US</span>
              {d.ukUsNote}
            </p>
          )}
        </div>
      ),
    },
    {
      key: "mnemonic",
      title: "Memory tip",
      icon: Lightbulb,
      show: !!d.mnemonic,
      content: (
        <p className="text-[14.5px] leading-relaxed" lang="vi">
          {d.mnemonic}
        </p>
      ),
    },
    {
      key: "usage",
      title: "Usage notes",
      icon: NotebookPen,
      show: d.usageNotes.length > 0,
      content: (
        <ul className="text-muted-foreground marker:text-primary list-disc space-y-1.5 pl-5 text-[14px]">
          {d.usageNotes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      ),
    },
    {
      key: "related",
      title: "Related vocabulary",
      icon: Link2,
      show: d.relatedWords.length > 0,
      content: (
        <div className="flex flex-wrap gap-1.5">
          {d.relatedWords.map((w) => {
            const link = view.links[normalizedKey(w)];
            return link ? (
              <Link
                key={w}
                href={`/library/${link.id}`}
                className="text-primary hover:bg-accent rounded-full border px-2.5 py-0.5 text-[13.5px]"
              >
                {w}
              </Link>
            ) : (
              <span key={w} className="rounded-full border px-2.5 py-0.5 text-[13.5px]">
                {w}
              </span>
            );
          })}
        </div>
      ),
    },
    { key: "notes", title: "Personal notes", icon: NotebookPen, show: true, content: <NotesEditor view={view} /> },
  ];
  return (
    <section>
      <SectionTitle n={12} icon={Sparkles}>
        More about this word
      </SectionTitle>
      <Accordion type="multiple" defaultValue={["mistakes"]} className="rounded-xl border px-3.5">
        {items
          .filter((i) => i.show)
          .map((i) => (
            <AccordionItem key={i.key} value={i.key}>
              <AccordionTrigger className="text-[14px]">
                <span className="flex items-center gap-2">
                  <i.icon className="text-muted-foreground size-4" />
                  {i.title}
                </span>
              </AccordionTrigger>
              <AccordionContent>{i.content}</AccordionContent>
            </AccordionItem>
          ))}
      </Accordion>
    </section>
  );
}

/**
 * The vocabulary learning screen (sections 1–12 in the required order).
 * Mandatory information is always reachable on this screen; additional
 * information is progressively disclosed.
 */
export function VocabularyLearningView({
  view,
  mode = "detail",
  actions,
  className,
}: {
  view: VocabularyView;
  mode?: ViewMode;
  actions?: React.ReactNode;
  className?: string;
}) {
  const prefs = usePreferences();
  const doc = view.doc;
  const [senseIndex, setSenseIndex] = useState(0);
  const sense = doc.senses[senseIndex] ?? doc.senses[0];
  const defaultShowVi = prefs.showTranslationsByDefault;
  const typeLabel = VOCAB_TYPE_LABELS[doc.type];
  const senseTabs = useMemo(
    () =>
      doc.senses.map((s, i) => ({ i, label: `${i + 1}. ${posLabel(s.partOfSpeech).en.toLowerCase()} · ${s.meaningVi.split(/[,;(]/)[0]}` })),
    [doc.senses],
  );

  return (
    <article className={cn("space-y-7", className)} aria-label={`${doc.headword} — vocabulary details`}>
      {/* 1–3: word, CEFR, pronunciation */}
      <header>
        <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-[13px]">
          <CefrBadge cefr={doc.cefr} estimated={doc.cefrSource !== "REFERENCE"} />
          <span>
            {typeLabel.en} · {typeLabel.vi}
          </span>
          {doc.topic && <span>· {doc.topic}</span>}
        </div>
        <div className="mt-2 flex flex-wrap items-end gap-x-3 gap-y-2">
          <h2
            className={cn(
              "headword min-w-0 font-medium wrap-anywhere",
              mode === "reveal" ? "sm:text-5xl" : "leading-[1.05] sm:text-6xl",
              hasLongWord(doc.headword) ? "text-[30px]" : mode === "reveal" ? "text-4xl" : "text-[42px]",
            )}
            lang="en"
          >
            {doc.headword}
          </h2>
          <AudioButton text={doc.headword} size="icon" variant="outline" className="mb-1 rounded-full" />
          {actions && <div className="mb-1 ml-auto flex flex-wrap items-center gap-1.5">{actions}</div>}
        </div>
        {doc.lemma && doc.lemma.toLowerCase() !== doc.headword.toLowerCase() && (
          <p className="text-muted-foreground mt-1 text-[13.5px]">Base form: {doc.lemma}</p>
        )}
        <PronunciationRow className="mt-3" text={doc.headword} uk={doc.pronunciation.uk} us={doc.pronunciation.us} />
      </header>

      {senseTabs.length > 1 && (
        <div role="tablist" aria-label="Senses" className="flex flex-wrap gap-1.5">
          {senseTabs.map((t) => (
            <button
              key={t.i}
              role="tab"
              aria-selected={t.i === senseIndex}
              onClick={() => setSenseIndex(t.i)}
              className={cn(
                "max-w-full truncate rounded-full border px-3 py-1.5 text-[13px] transition-colors sm:max-w-[260px]",
                t.i === senseIndex
                  ? "border-primary/50 bg-accent text-accent-foreground font-medium"
                  : "text-muted-foreground hover:bg-muted",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {sense ? (
        <SenseContent key={senseIndex} sense={sense} view={view} defaultShowVi={defaultShowVi} />
      ) : (
        <p className="text-muted-foreground rounded-xl border border-dashed p-4 text-sm">
          No meaning yet. Complete this entry to learn it.
        </p>
      )}

      {sense && <AdditionalInfo view={view} sense={sense} defaultShowVi={defaultShowVi} />}
    </article>
  );
}
