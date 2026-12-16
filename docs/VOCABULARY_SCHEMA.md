# Vocabulary content schema

The canonical **vocabulary document** (`src/lib/vocabulary/schema.ts`, Zod) is used for seed files, manual
editing, imports, AI output, JSON export and backups. Example: `content/seed/entries/workplace/mitigate.json`.

## Shape

```text
headword, lemma, type (WORD|PHRASE|COLLOCATION|PHRASAL_VERB|IDIOM|EXPRESSION)
cefr (A1–C2) + cefrSource (ESTIMATED|REFERENCE), category (roadmap), topic, subtopic, priority (1–5)
pronunciation { uk, us }                     – IPA in slashes
senses[]                                     – one per genuinely different meaning
  partOfSpeech, grammar { transitivity, countability, verbForms, plural, comparative, superlative,
                          prepositions[], notesVi }
  meaningVi, definitionEn, senseNoteVi
  synonyms[]   { word, meaningVi, partOfSpeech, note (usage difference), example }   + synonymException
  collocations[] { phrase, meaningVi, example, exampleVi, highlights[] }            + collocationException
  examples[]   { kind (WORKPLACE|IELTS_SPEAKING|IELTS_WRITING|DAILY|GENERAL), context, en, vi, highlights[] }
  antonyms[]   { word, meaningVi, note }
wordFamily[] { word, partOfSpeech, meaningVi }
grammarPatterns[] { pattern, example, exampleVi }
commonMistakes[] { incorrect, correct, explanationVi }
confusedWith[] { word, explanationVi, example }
formality, registerNote, ukUsNote, mnemonic, usageNotes[], relatedWords[], tags[], sourceContext
```

`highlights` are the exact substrings (whole words) of the sentence that realise the target, e.g. `["mitigated"]`
or `["figure", "out"]` for "figure it out". They drive highlighting, cloze exercises and validation.

## Completeness rules (READY)

Implemented in `src/lib/vocabulary/completeness.ts` (errors block READY; warnings never block):

- headword, CEFR, topic; UK and US IPA in slashes using IPA symbols
- ≥ 1 sense; per sense: Vietnamese meaning; English definition that does not repeat the headword;
  verbs: transitivity + all four verb forms; nouns: countability
- per sense: ≥ 3 complete synonyms (word, Vietnamese meaning, usage note, example) **or** a written
  `synonymException`; ≥ 3 collocations with Vietnamese meaning, example, translation and valid highlights
  **or** a `collocationException`
- per sense: ≥ 2 WORKPLACE examples; per entry: ≥ 1 IELTS_SPEAKING and ≥ 1 IELTS_WRITING example
- every example: English, Vietnamese translation, context/topic, highlights present in the sentence
- warnings: missing common mistakes, mnemonic, register, word family; ASCII `g` in IPA; duplicate sentences;
  more than 5 collocations.

## Statuses

| Content status | Meaning                                                                       |
| -------------- | ----------------------------------------------------------------------------- |
| DRAFT          | Kept as draft by the learner.                                                 |
| INCOMPLETE     | Missing mandatory information (listed in `missingFields`).                    |
| READY          | Complete; may enter learning sessions (DB trigger enforces completeness 100). |
| ARCHIVED       | Hidden from learning and the default library view; restorable.                |

Content status is independent of learning status (NEW … MASTERED). Verification is a third, independent
axis: UNREVIEWED, AI_REVIEWED (an independent AI review pass ran), HUMAN_VERIFIED (only by the learner).

## Provenance

`fieldProvenance` records per section (`basics, pronunciation, meaning, synonyms, collocations, examples,
antonyms, wordFamily, grammarPatterns, commonMistakes, confusedWith, register, mnemonic, usageNotes,
relatedWords`) the source (SEED, MANUAL, AI, IMPORT), whether it was edited manually, the AI model and time.
Child rows (examples, synonyms, collocations) also store their source. AI enrichment fills empty sections and
replaces AI/seed sections, but **preserves manual sections** unless the learner ticks "overwrite" in the preview.

## Senses and cards

Sense ids are stable across edits (matched by id, then by position), so editing an entry never loses its
flashcards. Removing a sense removes that sense's cards.

## Import formats

- **List**: one term per line / comma / semicolon; bullets and numbering are stripped; duplicates removed.
- **Text**: AI extraction (with privacy preview + confirmation) or a deterministic frequency heuristic.
- **CSV** (header row): `headword, lemma, type, cefr, category, topic, ipa_uk, ipa_us, part_of_speech,
meaning_vi, definition_en, example, example_vi, example_context, tags (| separated), mnemonic`.
  Flat CSV creates drafts; export uses the same columns plus `status`.
- **JSON**: an array of documents, `{ "entries": [...] }`, or a VocabFlow vocabulary export. Valid complete
  documents import as READY.

## Seed data

106 entries in `content/seed/entries/<category-folder>/<slug>.json`, authoring rules in
`content/seed/AUTHORING_GUIDE.md`, linguistic notes in `content/seed/REVIEW_NOTES.md`, review status in
`content/seed/linguistic-review.json`, quality report in `docs/SEED_QUALITY_REPORT.md`.
