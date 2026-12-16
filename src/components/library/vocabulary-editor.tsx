"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CircleCheck, CircleDashed, Loader2, Plus, Save, Sparkles, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Controller, useFieldArray, useForm, useWatch, type Control, type Resolver, type UseFormRegister } from "react-hook-form";
import { toast } from "sonner";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { usePreferences } from "@/components/preferences";
import { posLabel } from "@/components/vocab/primitives";
import { api, ApiError, errorMessage } from "@/lib/client/api";
import { assessCompleteness } from "@/lib/vocabulary/completeness";
import {
  CEFR_LEVELS,
  COUNTABILITY,
  EXAMPLE_KINDS,
  EXAMPLE_KIND_LABELS,
  FORMALITY,
  FORMALITY_LABELS,
  PARTS_OF_SPEECH,
  ROADMAP_CATEGORIES,
  ROADMAP_CATEGORY_DEFAULTS,
  TRANSITIVITY,
  VOCAB_TYPES,
  VOCAB_TYPE_LABELS,
} from "@/lib/vocabulary/constants";
import { normalizeDocument, vocabularyDocumentSchema, type VocabularyDocument } from "@/lib/vocabulary/schema";
import { SECTION_LABELS } from "@/lib/vocabulary/sections";

type Doc = VocabularyDocument;

const NONE = "__none";

/** Label wraps the control so every input has an accessible name. */
function Field({ label, children, hint, className }: { label: string; children: React.ReactNode; hint?: string; className?: string }) {
  return (
    <label className={cn("block space-y-1.5", className)}>
      <span className="block text-[12.5px] font-medium">{label}</span>
      {children}
      {hint && <span className="text-muted-foreground block text-[11.5px]">{hint}</span>}
    </label>
  );
}

function EnumSelect({
  control,
  name,
  options,
  nullable,
  placeholder,
}: {
  control: Control<Doc>;
  name: string;
  options: { value: string; label: string }[];
  nullable?: boolean;
  placeholder?: string;
}) {
  return (
    <Controller
      control={control}
      name={name as never}
      render={({ field }) => (
        <Select value={(field.value as string | null) ?? NONE} onValueChange={(v) => field.onChange(v === NONE ? null : v)}>
          <SelectTrigger className="w-full">
            <SelectValue placeholder={placeholder} />
          </SelectTrigger>
          <SelectContent>
            {nullable && <SelectItem value={NONE}>—</SelectItem>}
            {options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    />
  );
}

/** Edit a string[] as comma-separated (or newline-separated) text. */
function ListInput({
  control,
  name,
  placeholder,
  multiline,
}: {
  control: Control<Doc>;
  name: string;
  placeholder?: string;
  multiline?: boolean;
}) {
  return (
    <Controller
      control={control}
      name={name as never}
      render={({ field }) => {
        const value = ((field.value as string[] | undefined) ?? []).join(multiline ? "\n" : ", ");
        const parse = (s: string) =>
          s
            .split(multiline ? /\n/ : /,/)
            .map((x) => x.trim())
            .filter(Boolean);
        return multiline ? (
          <Textarea defaultValue={value} rows={3} placeholder={placeholder} onBlur={(e) => field.onChange(parse(e.target.value))} />
        ) : (
          <Input defaultValue={value} placeholder={placeholder} onBlur={(e) => field.onChange(parse(e.target.value))} />
        );
      }}
    />
  );
}

function ArrayCard({ title, onRemove, children }: { title: string; onRemove: () => void; children: React.ReactNode }) {
  return (
    <div className="bg-background/60 rounded-xl border p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-muted-foreground text-[12px] font-medium">{title}</span>
        <Button type="button" size="icon-xs" variant="ghost" onClick={onRemove} aria-label={`Remove ${title}`}>
          <Trash2 />
        </Button>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">{children}</div>
    </div>
  );
}

function SenseEditor({
  index,
  control,
  register,
  onRemove,
}: {
  index: number;
  control: Control<Doc>;
  register: UseFormRegister<Doc>;
  onRemove?: () => void;
}) {
  const base = `senses.${index}` as const;
  const synonyms = useFieldArray({ control, name: `${base}.synonyms` });
  const collocations = useFieldArray({ control, name: `${base}.collocations` });
  const examples = useFieldArray({ control, name: `${base}.examples` });
  const antonyms = useFieldArray({ control, name: `${base}.antonyms` });
  const pos = useWatch({ control, name: `${base}.partOfSpeech` });
  const verbForms = useWatch({ control, name: `${base}.grammar.verbForms` });
  return (
    <div className="bg-card space-y-5 rounded-2xl border p-4 sm:p-5">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Sense {index + 1}</h3>
        {onRemove && (
          <Button type="button" size="sm" variant="ghost" onClick={onRemove}>
            <Trash2 /> Remove sense
          </Button>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Part of speech">
          <EnumSelect
            control={control}
            name={`${base}.partOfSpeech`}
            options={PARTS_OF_SPEECH.map((p) => ({ value: p, label: `${posLabel(p).en} — ${posLabel(p).vi}` }))}
          />
        </Field>
        <Field label="Transitivity">
          <EnumSelect
            control={control}
            name={`${base}.grammar.transitivity`}
            nullable
            options={TRANSITIVITY.map((t) => ({ value: t, label: t.toLowerCase() }))}
          />
        </Field>
        <Field label="Countability">
          <EnumSelect
            control={control}
            name={`${base}.grammar.countability`}
            nullable
            options={COUNTABILITY.map((t) => ({ value: t, label: t.toLowerCase() }))}
          />
        </Field>
      </div>
      {(pos === "VERB" || pos === "PHRASAL_VERB" || verbForms) && (
        <Controller
          control={control}
          name={`${base}.grammar.verbForms`}
          render={({ field }) => {
            const vf = field.value ?? { thirdPerson: "", pastSimple: "", pastParticiple: "", presentParticiple: "", irregular: false };
            const set = (k: keyof typeof vf, v: string | boolean) => field.onChange({ ...vf, [k]: v });
            return (
              <div className="grid gap-2 sm:grid-cols-5">
                {(["thirdPerson", "pastSimple", "pastParticiple", "presentParticiple"] as const).map((k) => (
                  <Field
                    key={k}
                    label={
                      {
                        thirdPerson: "3rd person",
                        pastSimple: "Past simple",
                        pastParticiple: "Past participle",
                        presentParticiple: "-ing form",
                      }[k]
                    }
                  >
                    <Input value={vf[k]} onChange={(e) => set(k, e.target.value)} />
                  </Field>
                ))}
                <Field label="Irregular">
                  <Switch checked={vf.irregular} onCheckedChange={(v) => set("irregular", v)} />
                </Field>
              </div>
            );
          }}
        />
      )}
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Plural">
          <Input {...register(`${base}.grammar.plural`)} />
        </Field>
        <Field label="Comparative">
          <Input {...register(`${base}.grammar.comparative`)} />
        </Field>
        <Field label="Superlative">
          <Input {...register(`${base}.grammar.superlative`)} />
        </Field>
        <Field label="Prepositions">
          <ListInput control={control} name={`${base}.grammar.prepositions`} placeholder="with, about" />
        </Field>
      </div>
      <Field label="Grammar notes (Vietnamese)">
        <Textarea rows={2} {...register(`${base}.grammar.notesVi`)} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Vietnamese meaning *">
          <Textarea rows={2} {...register(`${base}.meaningVi`)} lang="vi" />
        </Field>
        <Field label="English definition *" hint="Learner-friendly English; must not contain the headword.">
          <Textarea rows={2} {...register(`${base}.definitionEn`)} />
        </Field>
      </div>
      <Field label="Sense explanation (Vietnamese)">
        <Textarea rows={2} {...register(`${base}.senseNoteVi`)} lang="vi" />
      </Field>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-[13px] font-semibold">Synonyms (≥3) *</h4>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => synonyms.append({ word: "", meaningVi: "", partOfSpeech: null, note: "", example: "" })}
          >
            <Plus /> Add synonym
          </Button>
        </div>
        {synonyms.fields.map((f, i) => (
          <ArrayCard key={f.id} title={`Synonym ${i + 1}`} onRemove={() => synonyms.remove(i)}>
            <Input placeholder="word" {...register(`${base}.synonyms.${i}.word`)} />
            <Input placeholder="Vietnamese meaning" {...register(`${base}.synonyms.${i}.meaningVi`)} />
            <Textarea
              className="sm:col-span-2"
              rows={2}
              placeholder="Usage difference (when is it NOT interchangeable?)"
              {...register(`${base}.synonyms.${i}.note`)}
            />
            <Input className="sm:col-span-2" placeholder="Example sentence" {...register(`${base}.synonyms.${i}.example`)} />
          </ArrayCard>
        ))}
        <Field label="Synonym exception (if fewer than 3 accurate synonyms exist)">
          <Input {...register(`${base}.synonymException`)} placeholder="Explain why" />
        </Field>
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-[13px] font-semibold">Collocations (3–5) *</h4>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => collocations.append({ phrase: "", meaningVi: "", example: "", exampleVi: "", highlights: [] })}
          >
            <Plus /> Add collocation
          </Button>
        </div>
        {collocations.fields.map((f, i) => (
          <ArrayCard key={f.id} title={`Collocation ${i + 1}`} onRemove={() => collocations.remove(i)}>
            <Input placeholder="phrase (e.g. mitigate risks)" {...register(`${base}.collocations.${i}.phrase`)} />
            <Input placeholder="Vietnamese meaning" {...register(`${base}.collocations.${i}.meaningVi`)} />
            <Input className="sm:col-span-2" placeholder="Example sentence" {...register(`${base}.collocations.${i}.example`)} />
            <Input
              className="sm:col-span-2"
              placeholder="Vietnamese translation of the example"
              {...register(`${base}.collocations.${i}.exampleVi`)}
            />
            <div className="sm:col-span-2">
              <ListInput
                control={control}
                name={`${base}.collocations.${i}.highlights`}
                placeholder="Highlight (exact words in the example, comma-separated)"
              />
            </div>
          </ArrayCard>
        ))}
        <Field label="Collocation exception">
          <Input {...register(`${base}.collocationException`)} placeholder="Explain why, if genuinely inapplicable" />
        </Field>
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-[13px] font-semibold">Examples * (≥2 workplace per sense; ≥1 IELTS Speaking & Writing per entry)</h4>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => examples.append({ kind: "WORKPLACE", context: "", en: "", vi: "", highlights: [] })}
          >
            <Plus /> Add example
          </Button>
        </div>
        {examples.fields.map((f, i) => (
          <ArrayCard key={f.id} title={`Example ${i + 1}`} onRemove={() => examples.remove(i)}>
            <EnumSelect
              control={control}
              name={`${base}.examples.${i}.kind`}
              options={EXAMPLE_KINDS.map((k) => ({ value: k, label: EXAMPLE_KIND_LABELS[k] }))}
            />
            <Input placeholder="Context or IELTS topic (e.g. Code review)" {...register(`${base}.examples.${i}.context`)} />
            <Textarea className="sm:col-span-2" rows={2} placeholder="English sentence" {...register(`${base}.examples.${i}.en`)} />
            <Textarea
              className="sm:col-span-2"
              rows={2}
              placeholder="Natural Vietnamese translation"
              {...register(`${base}.examples.${i}.vi`)}
              lang="vi"
            />
            <div className="sm:col-span-2">
              <ListInput
                control={control}
                name={`${base}.examples.${i}.highlights`}
                placeholder="Highlight: exact target words in the sentence (e.g. mitigated)"
              />
            </div>
          </ArrayCard>
        ))}
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-[13px] font-semibold">Antonyms</h4>
          <Button type="button" size="xs" variant="outline" onClick={() => antonyms.append({ word: "", meaningVi: "", note: null })}>
            <Plus /> Add antonym
          </Button>
        </div>
        {antonyms.fields.map((f, i) => (
          <ArrayCard key={f.id} title={`Antonym ${i + 1}`} onRemove={() => antonyms.remove(i)}>
            <Input placeholder="word" {...register(`${base}.antonyms.${i}.word`)} />
            <Input placeholder="Vietnamese meaning" {...register(`${base}.antonyms.${i}.meaningVi`)} />
          </ArrayCard>
        ))}
      </section>
    </div>
  );
}

const emptySense = (): Doc["senses"][number] => ({
  partOfSpeech: "NOUN",
  grammar: {
    transitivity: null,
    countability: null,
    verbForms: null,
    plural: null,
    comparative: null,
    superlative: null,
    prepositions: [],
    notesVi: null,
  },
  meaningVi: "",
  definitionEn: "",
  senseNoteVi: null,
  synonyms: [],
  synonymException: null,
  collocations: [],
  collocationException: null,
  examples: [],
  antonyms: [],
});

export function VocabularyEditor({
  id,
  initial,
  mode,
  topics = [],
}: {
  id?: string;
  initial: Doc;
  mode: "create" | "edit";
  /** Existing topics offered as suggestions (learners can only pick an existing topic). */
  topics?: string[];
}) {
  const router = useRouter();
  const prefs = usePreferences();
  const [saving, setSaving] = useState<null | "draft" | "save">(null);
  const [generating, setGenerating] = useState(false);
  const form = useForm<Doc>({
    defaultValues: initial,
    resolver: zodResolver(vocabularyDocumentSchema) as unknown as Resolver<Doc>,
    mode: "onBlur",
  });
  const { register, control, handleSubmit, reset, formState } = form;
  const senses = useFieldArray({ control, name: "senses" });
  const family = useFieldArray({ control, name: "wordFamily" });
  const mistakes = useFieldArray({ control, name: "commonMistakes" });
  const patterns = useFieldArray({ control, name: "grammarPatterns" });
  const confused = useFieldArray({ control, name: "confusedWith" });
  const values = useWatch({ control }) as Doc;
  const report = useMemo(() => {
    const parsed = vocabularyDocumentSchema.safeParse(values);
    return parsed.success ? assessCompleteness(normalizeDocument(parsed.data)) : null;
  }, [values]);

  const submit = (keepAsDraft: boolean) =>
    handleSubmit(async (doc) => {
      setSaving(keepAsDraft ? "draft" : "save");
      try {
        const r = await api<{ id: string; status: string }>(mode === "create" ? "/api/vocabulary" : `/api/vocabulary/${id}`, {
          method: mode === "create" ? "POST" : "PUT",
          body: { doc, keepAsDraft },
        });
        toast.success(r.status === "READY" ? "Saved — ready to learn" : `Saved as ${r.status.toLowerCase()}`, {
          description: r.status === "READY" ? undefined : "Complete the missing information before this entry can enter learning sessions.",
        });
        router.push(`/library/${r.id}`);
        router.refresh();
      } catch (e) {
        if (e instanceof ApiError && e.code === "CONFLICT") {
          const existingId = (e.details as { existingId?: string } | undefined)?.existingId;
          toast.error(e.message, {
            action: existingId ? { label: "Open", onClick: () => router.push(`/library/${existingId}`) } : undefined,
          });
        } else toast.error(errorMessage(e));
      } finally {
        setSaving(null);
      }
    })();

  const generate = async () => {
    const term = form.getValues("headword").trim();
    if (!term) return toast.error("Enter the word or phrase first");
    setGenerating(true);
    try {
      const r = await api<{ doc: Doc; uncertainties: string[] }>("/api/ai/generate", {
        method: "POST",
        body: { term, context: form.getValues("sourceContext") },
      });
      reset({ ...r.doc, headword: term });
      toast.success("AI draft generated — review it before saving", {
        description: r.uncertainties.length
          ? `Model notes: ${r.uncertainties.slice(0, 2).join("; ")}`
          : "AI content is never marked as verified.",
      });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setGenerating(false);
    }
  };

  return (
    <form onSubmit={(e) => e.preventDefault()} className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <div className="min-w-0 space-y-6">
        <div className="bg-card space-y-4 rounded-2xl border p-4 sm:p-5">
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
            <Field label="Word or phrase *">
              <Input
                {...register("headword")}
                className="h-10 text-[17px]"
                autoFocus={mode === "create"}
                aria-invalid={!!formState.errors.headword}
              />
            </Field>
            <Field label="Lemma / base form">
              <Input {...register("lemma")} />
            </Field>
          </div>
          {mode === "create" && prefs.aiEnabled && (
            <Button type="button" variant="outline" size="sm" onClick={generate} disabled={generating}>
              {generating ? <Loader2 className="animate-spin" /> : <Sparkles />} Generate complete entry with AI
            </Button>
          )}
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Type">
              <EnumSelect control={control} name="type" options={VOCAB_TYPES.map((t) => ({ value: t, label: VOCAB_TYPE_LABELS[t].en }))} />
            </Field>
            <Field label="CEFR (estimated)">
              <EnumSelect control={control} name="cefr" nullable options={CEFR_LEVELS.map((l) => ({ value: l, label: l }))} />
            </Field>
            <Field label="Roadmap category">
              <EnumSelect
                control={control}
                name="category"
                nullable
                options={ROADMAP_CATEGORIES.map((c) => ({ value: c, label: ROADMAP_CATEGORY_DEFAULTS[c].name }))}
              />
            </Field>
            <Field label="Priority (1–5)">
              <Input type="number" min={1} max={5} {...register("priority", { valueAsNumber: true })} />
            </Field>
            <Field label="Topic *" className="sm:col-span-2">
              <Input {...register("topic")} placeholder="e.g. Risk & problem solving" list="vocabulary-topics" />
              <datalist id="vocabulary-topics">
                {topics.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
            </Field>
            <Field label="Subtopic" className="sm:col-span-2">
              <Input {...register("subtopic")} />
            </Field>
            <Field label="British IPA *" className="sm:col-span-2" hint="In slashes with stress marks, e.g. /ˈmɪt.ɪ.ɡeɪt/">
              <Input {...register("pronunciation.uk")} className="font-ipa" />
            </Field>
            <Field label="American IPA *" className="sm:col-span-2">
              <Input {...register("pronunciation.us")} className="font-ipa" />
            </Field>
          </div>
        </div>

        {senses.fields.map((f, i) => (
          <SenseEditor
            key={f.id}
            index={i}
            control={control}
            register={register}
            onRemove={
              senses.fields.length > 1
                ? () => {
                    const hasHistory = !!form.getValues(`senses.${i}.id`);
                    if (
                      !hasHistory ||
                      window.confirm("Removing this sense also deletes its flashcards and review history when you save. Continue?")
                    )
                      senses.remove(i);
                  }
                : undefined
            }
          />
        ))}
        <Button type="button" variant="outline" onClick={() => senses.append(emptySense())}>
          <Plus /> Add another sense
        </Button>

        <div className="bg-card space-y-5 rounded-2xl border p-4 sm:p-5">
          <h3 className="font-semibold">Additional learning information</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Formality">
              <EnumSelect
                control={control}
                name="formality"
                nullable
                options={FORMALITY.map((f) => ({ value: f, label: FORMALITY_LABELS[f] }))}
              />
            </Field>
            <Field label="Register note" className="sm:col-span-2">
              <Input {...register("registerNote")} />
            </Field>
          </div>
          <Field label="British vs American usage">
            <Textarea rows={2} {...register("ukUsNote")} />
          </Field>
          <Field label="Memory tip (Vietnamese)">
            <Textarea rows={2} {...register("mnemonic")} lang="vi" />
          </Field>
          <Field label="Usage notes (one per line)">
            <ListInput control={control} name="usageNotes" multiline />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Related vocabulary (comma-separated)">
              <ListInput control={control} name="relatedWords" />
            </Field>
            <Field label="Tags (comma-separated)">
              <ListInput control={control} name="tags" />
            </Field>
          </div>

          {[
            {
              title: "Word family",
              arr: family,
              add: () => family.append({ word: "", partOfSpeech: "NOUN", meaningVi: null }),
              render: (i: number) => (
                <>
                  <Input placeholder="word" {...register(`wordFamily.${i}.word`)} />
                  <EnumSelect
                    control={control}
                    name={`wordFamily.${i}.partOfSpeech`}
                    options={PARTS_OF_SPEECH.map((p) => ({ value: p, label: posLabel(p).en }))}
                  />
                  <Input className="sm:col-span-2" placeholder="Vietnamese meaning" {...register(`wordFamily.${i}.meaningVi`)} />
                </>
              ),
            },
            {
              title: "Common mistakes",
              arr: mistakes,
              add: () => mistakes.append({ incorrect: "", correct: "", explanationVi: "" }),
              render: (i: number) => (
                <>
                  <Input placeholder="Incorrect" {...register(`commonMistakes.${i}.incorrect`)} />
                  <Input placeholder="Correct" {...register(`commonMistakes.${i}.correct`)} />
                  <Textarea
                    className="sm:col-span-2"
                    rows={2}
                    placeholder="Explanation (Vietnamese)"
                    {...register(`commonMistakes.${i}.explanationVi`)}
                  />
                </>
              ),
            },
            {
              title: "Grammar patterns",
              arr: patterns,
              add: () => patterns.append({ pattern: "", example: "", exampleVi: null }),
              render: (i: number) => (
                <>
                  <Input placeholder="Pattern" {...register(`grammarPatterns.${i}.pattern`)} />
                  <Input placeholder="Example" {...register(`grammarPatterns.${i}.example`)} />
                  <Input className="sm:col-span-2" placeholder="Vietnamese" {...register(`grammarPatterns.${i}.exampleVi`)} />
                </>
              ),
            },
            {
              title: "Frequently confused",
              arr: confused,
              add: () => confused.append({ word: "", explanationVi: "", example: null }),
              render: (i: number) => (
                <>
                  <Input placeholder="Word" {...register(`confusedWith.${i}.word`)} />
                  <Input placeholder="Example" {...register(`confusedWith.${i}.example`)} />
                  <Textarea
                    className="sm:col-span-2"
                    rows={2}
                    placeholder="Explanation (Vietnamese)"
                    {...register(`confusedWith.${i}.explanationVi`)}
                  />
                </>
              ),
            },
          ].map((group) => (
            <section key={group.title} className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-[13px] font-semibold">{group.title}</h4>
                <Button type="button" size="xs" variant="outline" onClick={group.add}>
                  <Plus /> Add
                </Button>
              </div>
              {group.arr.fields.map((f, i) => (
                <ArrayCard key={f.id} title={`${group.title} ${i + 1}`} onRemove={() => group.arr.remove(i)}>
                  {group.render(i)}
                </ArrayCard>
              ))}
            </section>
          ))}
          <Field label="Source context (where you met this word)">
            <Textarea rows={2} {...register("sourceContext")} />
          </Field>
        </div>
      </div>

      <aside className="lg:sticky lg:top-6 lg:self-start">
        <div className="bg-card rounded-2xl border p-4">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold">Completeness</h3>
            <span className={cn("tabular text-lg font-semibold", report?.ready ? "text-success" : "text-warning")}>
              {report?.score ?? 0}%
            </span>
          </div>
          <p className="text-muted-foreground mt-1 text-[12.5px]">
            Only complete entries (READY) can enter learning sessions. You can always save incomplete work.
          </p>
          <ul className="mt-3 max-h-[45vh] space-y-1.5 overflow-y-auto text-[12.5px]">
            {report?.ready && (
              <li className="text-success flex items-center gap-1.5">
                <CircleCheck className="size-3.5" /> All mandatory information present
              </li>
            )}
            {report?.errors.slice(0, 40).map((e, i) => (
              <li key={i} className="text-muted-foreground flex gap-1.5">
                <CircleDashed className="text-warning mt-0.5 size-3.5 shrink-0" />
                <span>
                  <span className="text-foreground font-medium">
                    {SECTION_LABELS[e.section as keyof typeof SECTION_LABELS] ?? e.section}:
                  </span>{" "}
                  {e.message}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-4 grid gap-2">
            <Button type="button" onClick={() => submit(false)} disabled={!!saving}>
              {saving === "save" ? <Loader2 className="animate-spin" /> : <Save />} Save
            </Button>
            <Button type="button" variant="outline" onClick={() => submit(true)} disabled={!!saving}>
              {saving === "draft" ? <Loader2 className="animate-spin" /> : null} Save as draft
            </Button>
          </div>
          {Object.keys(formState.errors).length > 0 && (
            <p className="text-destructive mt-2 text-[12px]">Some fields are invalid (check the headword and lengths).</p>
          )}
        </div>
      </aside>
    </form>
  );
}
