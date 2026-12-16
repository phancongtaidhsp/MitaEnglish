import { EXAMPLE_KIND_LABELS, POS_LABELS, type PartOfSpeech } from "@/lib/vocabulary/constants";
import { makeCloze } from "@/lib/vocabulary/highlight";
import type { ExampleSentence, Sense, VocabularyDocument } from "@/lib/vocabulary/schema";
import { spellingVariants } from "./grading";
import { createRng, type Rng } from "./random";
import { EXERCISE_META, type ExerciseType, type GeneratedExercise } from "./types";

/**
 * Deterministic exercise generation from vocabulary content.
 * Every exercise is built from real, validated content (examples, collocations,
 * synonyms, common mistakes, word family) — never from templates with
 * substituted words, except for the deliberately unnatural distractors of the
 * "most natural sentence" exercise.
 */

export interface TargetItem {
  id: string;
  doc: VocabularyDocument;
  senseIndex?: number;
}

/** Light-weight view of other entries, used for distractors. */
export interface PoolItem {
  id: string;
  headword: string;
  cefr: string | null;
  category: string | null;
  partOfSpeech: string;
  meaningVi: string;
  definitionEn: string;
  synonyms: string[];
  examples?: { en: string; highlights: string[] }[];
}

export interface GenerateContext {
  pool: PoolItem[];
  seed: string;
  /** Other targets studied together (reading passages, matching). */
  companions?: TargetItem[];
}

const short = (s: string, max = 90) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const firstClause = (s: string) => s.split(/[,;(]/)[0]!.trim();
const posLabel = (pos: string) => POS_LABELS[pos as PartOfSpeech] ?? { en: pos, vi: pos };

function sense(item: TargetItem): Sense {
  return item.doc.senses[item.senseIndex ?? 0] ?? item.doc.senses[0]!;
}

/** All surface forms of the target word (for "right word, wrong form" feedback). */
export function wordForms(doc: VocabularyDocument): string[] {
  const forms = new Set<string>([doc.headword, doc.lemma]);
  for (const s of doc.senses) {
    const vf = s.grammar.verbForms;
    if (vf) [vf.thirdPerson, vf.pastSimple, vf.pastParticiple, vf.presentParticiple].forEach((f) => f && forms.add(f));
    [s.grammar.plural, s.grammar.comparative, s.grammar.superlative].forEach((f) => f && forms.add(f));
    for (const e of s.examples) if (e.highlights.length === 1) forms.add(e.highlights[0]!);
  }
  return [...forms].filter(Boolean);
}

/** Accepted answers for producing the base form (lemma) of the target. */
export function acceptedBaseForms(doc: VocabularyDocument): string[] {
  const base = [doc.lemma || doc.headword];
  if (doc.headword !== base[0]) base.push(doc.headword);
  return [...new Set([...base, ...base.flatMap(spellingVariants)])];
}

function acceptedForSurface(surface: string): string[] {
  return [surface, ...spellingVariants(surface)];
}

function hintFor(answer: string): string {
  const words = answer.split(" ");
  return words.map((w) => `${w[0]}${"_".repeat(Math.max(0, w.length - 1))}`).join(" ") + `  (${answer.replace(/\s/g, "").length} letters)`;
}

function explanation(item: TargetItem, extra?: string): string {
  const s = sense(item);
  const pos = posLabel(s.partOfSpeech);
  const lines = [`“${item.doc.headword}” (${pos.vi.toLowerCase()}): ${s.meaningVi}`];
  if (extra) lines.push(extra);
  if (s.senseNoteVi) lines.push(s.senseNoteVi);
  return lines.join("\n");
}

/** Distractor candidates ranked by similarity (same part of speech, category, CEFR). */
function rankDistractors(item: TargetItem, pool: PoolItem[], rng: Rng): PoolItem[] {
  const s = sense(item);
  const exclude = new Set([
    item.doc.headword.toLowerCase(),
    ...s.synonyms.map((x) => x.word.toLowerCase()),
    ...item.doc.relatedWords.map((w) => w.toLowerCase()),
  ]);
  const cefrIndex = (c: string | null) => (c ? "A1A2B1B2C1C2".indexOf(c) / 2 : 3);
  return pool
    .filter((p) => p.id !== item.id && !exclude.has(p.headword.toLowerCase()) && p.meaningVi.trim() !== s.meaningVi.trim())
    .filter((p) => !p.synonyms.map((x) => x.toLowerCase()).includes(item.doc.headword.toLowerCase()))
    .map((p) => ({
      p,
      score:
        (p.partOfSpeech === s.partOfSpeech ? 4 : 0) +
        (p.category === item.doc.category ? 1 : 0) -
        Math.abs(cefrIndex(p.cefr) - cefrIndex(item.doc.cefr)) * 0.5 +
        rng.next() * 1.5,
    }))
    .sort((a, b) => b.score - a.score)
    .map((x) => x.p);
}

const ANSWER_IS_HEADWORD = new Set<ExerciseType>(["MCQ_WORD", "MCQ_DEFINITION", "READING", "WORD_FAMILY"]);

function choiceExercise(
  type: ExerciseType,
  item: TargetItem,
  rng: Rng,
  correct: string,
  distractors: string[],
  data: Record<string, unknown>,
  instruction: string,
  extra?: string,
): GeneratedExercise | null {
  const unique = [...new Set(distractors.filter((d) => d && d.trim().toLowerCase() !== correct.trim().toLowerCase()))].slice(0, 3);
  if (unique.length < 2) return null;
  const options = rng.shuffle([correct, ...unique]);
  return {
    public: {
      type,
      instruction,
      skill: EXERCISE_META[type].skill,
      vocabularyId: item.id,
      // The headword is the answer for "choose the word" style questions, so it is only sent when it is part of the prompt.
      headword: ANSWER_IS_HEADWORD.has(type) ? null : item.doc.headword,
      data: { ...data, options },
      hint: null,
    },
    private: { kind: "choice", correctIndex: options.indexOf(correct) },
    explanationVi: explanation(item, extra),
    senseIndex: item.senseIndex ?? 0,
    vocabularyIds: [item.id],
  };
}

function examplesOf(item: TargetItem, kinds?: ExampleSentence["kind"][]): ExampleSentence[] {
  const s = sense(item);
  const all = item.doc.senses.flatMap((x) => x.examples);
  const own = s.examples.length ? s.examples : all;
  return kinds ? own.filter((e) => kinds.includes(e.kind)) : own;
}

/**
 * Sentence completion restricted to one context (workplace, daily conversation, IELTS).
 * Same data shape and grading as FILL_BLANK, so the same UI renders it.
 */
function contextCloze(
  type: ExerciseType,
  item: TargetItem,
  rng: Rng,
  kinds: ExampleSentence["kind"][],
  instruction: string,
): GeneratedExercise | null {
  const candidates = examplesOf(item, kinds).filter((e) => e.highlights.length > 0);
  if (!candidates.length) return null;
  const ex = rng.pick(candidates);
  const cloze = makeCloze(ex.en, ex.highlights);
  if (!cloze) return null;
  return {
    public: {
      type,
      instruction,
      skill: "PRODUCTION",
      vocabularyId: item.id,
      headword: null,
      data: {
        sentence: cloze.cloze,
        translationVi: ex.vi,
        blanks: cloze.answers.length,
        context: ex.context,
        kind: EXAMPLE_KIND_LABELS[ex.kind],
        dialogue: type === "CONVERSATION",
      },
      hint: hintFor(cloze.answers.join(" ")),
    },
    private: { kind: "blanks", accepted: cloze.answers.map(acceptedForSurface), otherForms: wordForms(item.doc) },
    explanationVi: explanation(item, `Câu đầy đủ: ${ex.en}`),
    senseIndex: item.senseIndex ?? 0,
    vocabularyIds: [item.id],
  };
}

// ───────────────────────── Generators ─────────────────────────

const generators: Record<ExerciseType, (item: TargetItem, ctx: GenerateContext, rng: Rng) => GeneratedExercise | null> = {
  MCQ_MEANING(item, ctx, rng) {
    const s = sense(item);
    const d = rankDistractors(item, ctx.pool, rng)
      .slice(0, 8)
      .map((p) => short(p.meaningVi));
    return choiceExercise(
      "MCQ_MEANING",
      item,
      rng,
      short(s.meaningVi),
      rng.shuffle(d),
      { word: item.doc.headword, ipa: item.doc.pronunciation.us ?? item.doc.pronunciation.uk, partOfSpeech: s.partOfSpeech },
      "Choose the Vietnamese meaning",
    );
  },

  MCQ_WORD(item, ctx, rng) {
    const s = sense(item);
    const d = rankDistractors(item, ctx.pool, rng)
      .slice(0, 6)
      .map((p) => p.headword);
    return choiceExercise(
      "MCQ_WORD",
      item,
      rng,
      item.doc.headword,
      rng.shuffle(d),
      { meaningVi: s.meaningVi, partOfSpeech: s.partOfSpeech },
      "Choose the English word or phrase",
    );
  },

  MCQ_DEFINITION(item, ctx, rng) {
    const s = sense(item);
    const d = rankDistractors(item, ctx.pool, rng)
      .slice(0, 6)
      .map((p) => p.headword);
    return choiceExercise(
      "MCQ_DEFINITION",
      item,
      rng,
      item.doc.headword,
      rng.shuffle(d),
      { definitionEn: s.definitionEn, partOfSpeech: s.partOfSpeech },
      "Which word matches this definition?",
    );
  },

  FILL_BLANK(item, _ctx, rng) {
    const candidates = examplesOf(item).filter((e) => e.highlights.length > 0);
    if (!candidates.length) return null;
    const ex = rng.pick(candidates);
    const cloze = makeCloze(ex.en, ex.highlights);
    if (!cloze) return null;
    const answers = cloze.answers;
    return {
      public: {
        type: "FILL_BLANK",
        instruction: answers.length > 1 ? "Fill in the blanks" : "Fill in the blank",
        skill: "PRODUCTION",
        vocabularyId: item.id,
        headword: null,
        data: {
          sentence: cloze.cloze,
          translationVi: ex.vi,
          blanks: answers.length,
          context: ex.context,
          kind: EXAMPLE_KIND_LABELS[ex.kind],
        },
        hint: hintFor(answers.join(" ")),
      },
      private: { kind: "blanks", accepted: answers.map(acceptedForSurface), otherForms: wordForms(item.doc) },
      explanationVi: explanation(item, `Câu đầy đủ: ${ex.en}`),
      senseIndex: item.senseIndex ?? 0,
      vocabularyIds: [item.id],
    };
  },

  WORKPLACE_CLOZE: (item, _ctx, rng) => contextCloze("WORKPLACE_CLOZE", item, rng, ["WORKPLACE"], "Complete the workplace message"),

  CONVERSATION: (item, _ctx, rng) =>
    contextCloze("CONVERSATION", item, rng, ["DAILY", "GENERAL"], "Complete what you would say in this conversation"),

  IELTS_CLOZE: (item, _ctx, rng) =>
    contextCloze("IELTS_CLOZE", item, rng, ["IELTS_SPEAKING", "IELTS_WRITING"], "Complete the IELTS sentence"),

  RECALL_WORD(item, _ctx, rng) {
    const s = sense(item);
    const ex = rng.pick(
      examplesOf(item)
        .filter((e) => e.highlights.length > 0)
        .concat([]) as ExampleSentence[],
    );
    const cloze = ex ? makeCloze(ex.en, ex.highlights) : null;
    const answer = item.doc.lemma || item.doc.headword;
    return {
      public: {
        type: "RECALL_WORD",
        instruction: "Type the English word or phrase (base form)",
        skill: "PRODUCTION",
        vocabularyId: item.id,
        headword: null,
        data: { meaningVi: s.meaningVi, partOfSpeech: s.partOfSpeech, contextVi: ex?.vi ?? null, cloze: cloze?.cloze ?? null },
        hint: hintFor(answer),
      },
      private: { kind: "text", accepted: acceptedBaseForms(item.doc), otherForms: wordForms(item.doc) },
      explanationVi: explanation(item, ex ? `Ví dụ: ${ex.en}` : undefined),
      senseIndex: item.senseIndex ?? 0,
      vocabularyIds: [item.id],
    };
  },

  COLLOCATION(item, _ctx, rng) {
    const s = sense(item);
    const usable = s.collocations.filter((c) => c.phrase.split(" ").length >= 2);
    if (!usable.length) return null;
    const col = rng.pick(usable);
    // Blank the part of the collocation that realises the target word.
    const lemmaTokens = (item.doc.lemma || item.doc.headword).toLowerCase().split(" ");
    const words = col.phrase.split(" ");
    const stem = (w: string) =>
      w
        .toLowerCase()
        .replace(/[^a-z]/g, "")
        .slice(0, Math.max(4, Math.min(w.length - 2, 6)));
    let idx = words.map((w, i) => (lemmaTokens.some((t) => stem(w) && t.startsWith(stem(w).slice(0, 4))) ? i : -1)).filter((i) => i >= 0);
    if (idx.length === 0 || idx.length === words.length) idx = [0];
    const answer = idx.map((i) => words[i]).join(" ");
    const cloze = words
      .map((w, i) => (idx.includes(i) ? "_____" : w))
      .join(" ")
      .replace(/(_____ )+_____/g, "_____");
    return {
      public: {
        type: "COLLOCATION",
        instruction: "Complete the collocation",
        skill: "PRODUCTION",
        vocabularyId: item.id,
        headword: null,
        data: { cloze, meaningVi: col.meaningVi, exampleVi: col.exampleVi },
        hint: hintFor(answer),
      },
      private: { kind: "text", accepted: acceptedForSurface(answer), otherForms: wordForms(item.doc) },
      explanationVi: explanation(item, `“${col.phrase}”: ${col.meaningVi}\nVí dụ: ${col.example}`),
      senseIndex: item.senseIndex ?? 0,
      vocabularyIds: [item.id],
    };
  },

  DICTATION(item, _ctx, rng) {
    const useSentence = rng.next() < 0.6;
    const ex = rng.pick(examplesOf(item));
    const text = useSentence && ex ? ex.en : item.doc.headword;
    return {
      public: {
        type: "DICTATION",
        instruction: useSentence ? "Listen and type the sentence" : "Listen and type the word",
        skill: "RECOGNITION",
        vocabularyId: item.id,
        headword: null,
        data: { audioText: text, mode: useSentence ? "sentence" : "word" },
        hint: null,
      },
      private: useSentence ? { kind: "sentence", accepted: [text] } : { kind: "text", accepted: acceptedForSurface(text), otherForms: [] },
      explanationVi: explanation(item, useSentence && ex ? `Câu: ${ex.en}\n${ex.vi}` : undefined),
      senseIndex: item.senseIndex ?? 0,
      vocabularyIds: [item.id],
    };
  },

  ERROR_CORRECTION(item, _ctx, rng) {
    const usable = item.doc.commonMistakes.filter((m) => m.incorrect && m.correct);
    if (!usable.length) return null;
    const m = rng.pick(usable);
    const accepted = m.correct
      .split(/\s+\/\s+/)
      .map((x) => x.trim())
      .filter(Boolean);
    return {
      public: {
        type: "ERROR_CORRECTION",
        instruction: "This sentence contains a typical mistake. Rewrite it correctly.",
        skill: "PRODUCTION",
        vocabularyId: item.id,
        headword: item.doc.headword,
        data: { incorrect: m.incorrect },
        hint: null,
      },
      private: { kind: "sentence", accepted },
      explanationVi: m.explanationVi,
      senseIndex: item.senseIndex ?? 0,
      vocabularyIds: [item.id],
    };
  },

  MATCHING(item, ctx, rng) {
    const companions = (ctx.companions ?? []).filter((c) => c.id !== item.id);
    // Pool words are filler only: they are not recorded as attempts (they may not have been studied yet).
    const fromPool = rankDistractors(item, ctx.pool, rng)
      .slice(0, 6)
      .map((p) => ({ id: p.id, headword: p.headword, meaningVi: p.meaningVi, studied: false }));
    const label = (m: string) => short(firstClause(m), 70);
    const entries = [
      { id: item.id, headword: item.doc.headword, meaningVi: sense(item).meaningVi, studied: true },
      ...companions.map((c) => ({ id: c.id, headword: c.doc.headword, meaningVi: sense(c).meaningVi, studied: true })),
      ...fromPool,
    ]
      .filter(
        (e, i, arr) => arr.findIndex((x) => x.id === e.id || label(x.meaningVi).toLowerCase() === label(e.meaningVi).toLowerCase()) === i,
      )
      .slice(0, 5);
    if (entries.length < 3) return null;
    const right = rng.shuffle(entries.map((e) => label(e.meaningVi)));
    const pairs = entries.map((e) => right.indexOf(label(e.meaningVi)));
    return {
      public: {
        type: "MATCHING",
        instruction: "Match each English item with its Vietnamese meaning",
        skill: "RECOGNITION",
        vocabularyId: item.id,
        headword: null,
        data: { left: entries.map((e) => e.headword), right },
        hint: null,
      },
      private: { kind: "matching", pairs },
      explanationVi: entries.map((e) => `${e.headword}: ${e.meaningVi}`).join("\n"),
      senseIndex: item.senseIndex ?? 0,
      // Aligned with `pairs`; "" marks filler entries that are not recorded.
      vocabularyIds: entries.map((e) => (e.studied ? e.id : "")),
    };
  },

  CONTEXT_SELECTION(item, ctx, rng) {
    const s = sense(item);
    const correctEx = rng.pick(examplesOf(item).filter((e) => e.kind !== "IELTS_WRITING" && e.highlights.length > 0) as ExampleSentence[]);
    if (!correctEx) return null;
    const wrong: string[] = item.doc.commonMistakes.map((m) => m.incorrect).filter(Boolean);
    // Unnatural sentences: put the target into another entry's example with a different part of speech.
    const others = rng.shuffle(ctx.pool.filter((p) => p.id !== item.id && p.partOfSpeech !== s.partOfSpeech && p.examples?.length));
    for (const o of others) {
      if (wrong.length >= 5) break;
      const ex = o.examples!.find((e) => e.highlights.length === 1);
      if (!ex) continue;
      const cloze = makeCloze(ex.en, ex.highlights, item.doc.lemma || item.doc.headword);
      if (cloze) wrong.push(cloze.cloze);
    }
    return choiceExercise(
      "CONTEXT_SELECTION",
      item,
      rng,
      correctEx.en,
      rng.shuffle(wrong),
      { word: item.doc.headword },
      `Which sentence uses “${item.doc.headword}” most naturally?`,
      `Câu đúng: ${correctEx.en}\n${correctEx.vi}`,
    );
  },

  SYNONYM_CHOICE(item, _ctx, rng) {
    const s = sense(item);
    const syns = s.synonyms.filter((x) => x.word && x.note);
    if (syns.length < 3) return null;
    const target = rng.pick(syns);
    return choiceExercise(
      "SYNONYM_CHOICE",
      item,
      rng,
      target.word,
      syns.filter((x) => x !== target).map((x) => x.word),
      { word: item.doc.headword, cue: target.note, example: null },
      `Synonyms of “${item.doc.headword}”: which one matches this usage note?`,
      `${target.word} (${target.meaningVi}): ${target.note}\nVí dụ: ${target.example}`,
    );
  },

  WORD_FAMILY(item, _ctx, rng) {
    const family = item.doc.wordFamily.filter((w) => w.word);
    const distinctPos = [...new Set(family.map((w) => w.partOfSpeech))];
    if (family.length < 2 || distinctPos.length < 2) return null;
    const askable = family.filter((w) => w.word.toLowerCase() !== item.doc.headword.toLowerCase());
    if (askable.length === 0) return null;
    const target = rng.pick(askable);
    const correctPosCount = family.filter((w) => w.partOfSpeech === target.partOfSpeech).length;
    if (correctPosCount > 1) return null;
    const pos = posLabel(target.partOfSpeech);
    return choiceExercise(
      "WORD_FAMILY",
      item,
      rng,
      target.word,
      family.filter((w) => w !== target).map((w) => w.word),
      { word: item.doc.headword, targetPos: `${pos.en} · ${pos.vi}` },
      `Which form of “${item.doc.headword}” is the ${pos.en.toLowerCase()}?`,
      family.map((w) => `${w.word} — ${posLabel(w.partOfSpeech).vi}${w.meaningVi ? `: ${w.meaningVi}` : ""}`).join("\n"),
    );
  },

  READING(item, ctx, rng) {
    const group = [item, ...(ctx.companions ?? []).filter((c) => c.id !== item.id)].slice(0, 3);
    const sentences = group
      .map((g) => {
        const ex = examplesOf(g, ["DAILY", "WORKPLACE", "IELTS_SPEAKING"]).filter((e) => e.highlights.length === 1);
        return ex.length ? { item: g, ex: rng.pick(ex) } : null;
      })
      .filter((x): x is { item: TargetItem; ex: ExampleSentence } => x !== null);
    if (sentences.length < 2) return null;
    const passage = sentences.map((x) => x.ex.en).join(" ");

    // Comprehension variant: which statement is NOT in the passage? Options are Vietnamese renderings of
    // the passage's sentences plus one real example of the same words that the passage does not contain,
    // so answering requires understanding each sentence, not spotting a word.
    const used = new Set(sentences.map((x) => x.ex.en));
    const outside = group.flatMap((g) => examplesOf(g).filter((e) => !used.has(e.en) && e.vi.trim()));
    if (rng.int(2) === 0 && outside.length > 0) {
      const notSaid = rng.pick(outside);
      return choiceExercise(
        "READING",
        item,
        rng,
        notSaid.vi,
        sentences.map((x) => x.ex.vi),
        { passage, question: "Which statement is NOT said in the passage?", comprehension: true },
        "Read the short passage and answer the comprehension question",
        `Không có trong đoạn văn: ${notSaid.en}\n` + sentences.map((x) => `${x.ex.en}\n→ ${x.ex.vi}`).join("\n"),
      );
    }

    const target = sentences[0]!;
    const correct = target.ex.highlights[0]!;
    const distractors = sentences.slice(1).map((x) => x.ex.highlights[0]!);
    const pool = rankDistractors(item, ctx.pool, rng)
      .slice(0, 3)
      .map((p) => p.headword);
    return choiceExercise(
      "READING",
      item,
      rng,
      correct,
      [...distractors, ...pool],
      { passage, question: `In the passage, which word or phrase means “${short(firstClause(sense(item).meaningVi), 70)}”?` },
      "Read the short passage and answer the question",
      sentences.map((x) => `${x.ex.en}\n→ ${x.ex.vi}`).join("\n"),
    );
  },

  TRANSLATE_VI_EN(item, _ctx, rng) {
    const ex = rng.pick(examplesOf(item));
    if (!ex) return null;
    return subjective(
      "TRANSLATE_VI_EN",
      item,
      "Translate into natural English",
      { vi: ex.vi, word: item.doc.headword, context: ex.context },
      [ex.en],
      null,
      `Dùng “${item.doc.headword}” đúng nghĩa và đúng ngữ pháp; câu tự nhiên như người bản xứ.`,
    );
  },

  TRANSLATE_EN_VI(item, _ctx, rng) {
    const ex = rng.pick(examplesOf(item));
    if (!ex) return null;
    return subjective(
      "TRANSLATE_EN_VI",
      item,
      "Translate into natural Vietnamese",
      { en: ex.en, highlights: ex.highlights, word: item.doc.headword },
      [ex.vi],
      null,
      "Dịch tự nhiên, đúng nghĩa của từ trong ngữ cảnh, không dịch word-by-word.",
    );
  },

  SENTENCE_BUILD(item) {
    const s = sense(item);
    const models = s.examples.slice(0, 3).map((e) => e.en);
    return subjective(
      "SENTENCE_BUILD",
      item,
      `Write an original sentence using “${item.doc.headword}”`,
      {
        word: item.doc.headword,
        meaningVi: s.meaningVi,
        collocations: s.collocations.map((c) => c.phrase).slice(0, 4),
      },
      models,
      null,
      "Câu của bạn nên dùng đúng nghĩa, đúng ngữ pháp và một collocation tự nhiên nếu có thể.",
    );
  },

  WORKPLACE_SIM(item, _ctx, rng) {
    const ex = rng.pick(examplesOf(item, ["WORKPLACE"]));
    if (!ex) return null;
    const scenario = `Situation: ${ex.context ?? "At work"}. Write what you would say or post (1–3 sentences) using “${item.doc.headword}”.`;
    return subjective(
      "WORKPLACE_SIM",
      item,
      "Workplace simulation",
      { scenario, context: ex.context, word: item.doc.headword, situationVi: ex.vi },
      [ex.en],
      ex.vi,
      "Ngữ điệu chuyên nghiệp, rõ ràng, phù hợp tình huống (Slack, email, họp...).",
    );
  },

  IELTS_SPEAKING(item, _ctx, rng) {
    const ex = rng.pick(item.doc.senses.flatMap((s) => s.examples).filter((e) => e.kind === "IELTS_SPEAKING"));
    if (!ex) return null;
    const question = `IELTS Speaking · ${ex.context ?? "General"}: talk about this topic for 20–40 seconds and use “${item.doc.headword}” naturally.`;
    return subjective(
      "IELTS_SPEAKING",
      item,
      "IELTS Speaking practice",
      { question, topic: ex.context, word: item.doc.headword, speak: true },
      [ex.en],
      ex.vi,
      "Trả lời tự nhiên, mạch lạc, có ví dụ cá nhân. Đây là phản hồi tham khảo, không phải điểm IELTS chính thức.",
    );
  },

  IELTS_WRITING(item, _ctx, rng) {
    const ex = rng.pick(item.doc.senses.flatMap((s) => s.examples).filter((e) => e.kind === "IELTS_WRITING"));
    if (!ex) return null;
    const prompt = `IELTS Writing Task 2 · ${ex.context ?? "General"}: write 1–3 sentences for an essay on this topic using “${item.doc.headword}”.`;
    return subjective(
      "IELTS_WRITING",
      item,
      "IELTS Writing practice",
      { prompt, topic: ex.context, word: item.doc.headword },
      [ex.en],
      ex.vi,
      "Văn phong học thuật, cấu trúc câu đa dạng, dùng từ chính xác, không gượng ép. Phản hồi chỉ mang tính tham khảo.",
    );
  },

  SPEAK_REPEAT(item, _ctx, rng) {
    const ex = rng.pick(examplesOf(item));
    if (!ex) return null;
    return {
      public: {
        type: "SPEAK_REPEAT",
        instruction: "Read the sentence aloud",
        skill: "PRODUCTION",
        vocabularyId: item.id,
        headword: item.doc.headword,
        data: { sentence: ex.en, highlights: ex.highlights, translationVi: ex.vi },
        hint: null,
      },
      private: { kind: "sentence", accepted: [ex.en] },
      explanationVi: "So sánh chỉ dựa trên văn bản nhận dạng giọng nói (transcript); đây không phải đánh giá phát âm chính xác.",
      senseIndex: item.senseIndex ?? 0,
      vocabularyIds: [item.id],
    };
  },
};

function subjective(
  type: ExerciseType,
  item: TargetItem,
  instruction: string,
  data: Record<string, unknown>,
  modelAnswers: string[],
  modelTranslation: string | null,
  criteriaVi: string,
): GeneratedExercise {
  return {
    public: { type, instruction, skill: EXERCISE_META[type].skill, vocabularyId: item.id, headword: item.doc.headword, data, hint: null },
    private: { kind: "subjective", modelAnswers, modelTranslation, targetWord: item.doc.headword, criteriaVi },
    explanationVi: explanation(item),
    senseIndex: item.senseIndex ?? 0,
    vocabularyIds: [item.id],
  };
}

/** Build one exercise; returns null when the content cannot support this type. */
export function generateExercise(type: ExerciseType, item: TargetItem, ctx: GenerateContext): GeneratedExercise | null {
  const rng = createRng(`${ctx.seed}:${type}:${item.id}:${item.senseIndex ?? 0}`);
  try {
    return generators[type](item, ctx, rng);
  } catch {
    return null;
  }
}

/** Try preferred types in order and return the first that the content supports. */
export function generateFirstAvailable(types: ExerciseType[], item: TargetItem, ctx: GenerateContext): GeneratedExercise | null {
  for (const t of types) {
    const ex = generateExercise(t, item, ctx);
    if (ex) return ex;
  }
  return null;
}

export function poolItemFromDocument(id: string, doc: VocabularyDocument, withExamples = false): PoolItem {
  const s = doc.senses[0];
  return {
    id,
    headword: doc.headword,
    cefr: doc.cefr,
    category: doc.category,
    partOfSpeech: s?.partOfSpeech ?? "PHRASE",
    meaningVi: s?.meaningVi ?? "",
    definitionEn: s?.definitionEn ?? "",
    synonyms: s?.synonyms.map((x) => x.word) ?? [],
    examples: withExamples ? doc.senses.flatMap((x) => x.examples.map((e) => ({ en: e.en, highlights: e.highlights }))) : undefined,
  };
}
