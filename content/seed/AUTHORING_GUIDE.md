# Seed vocabulary authoring guide

Every seed entry is one JSON file in `content/seed/entries/<category-folder>/<slug>.json`
(slug = lower-case headword with spaces → hyphens, e.g. `take-into-account.json`).

The format is the `vocabularyDocumentSchema` in `src/lib/vocabulary/schema.ts`; the mandatory
content rules are in `src/lib/vocabulary/completeness.ts`. The canonical, complete example is
`content/seed/entries/workplace/mitigate.json` — match its depth and quality.

Validate as you go:

```bash
pnpm tsx scripts/validate-seed.ts content/seed/entries/<category-folder> --verbose
```

An entry is acceptable only when the validator reports it complete (READY) with no
duplicate sentences. Fix warnings where it makes linguistic sense.

## Learner

Vietnamese native speaker, B1–B2 aiming for C1; IELTS Speaking/Writing target 6.5–7.5.
Backend software engineer (5 years; Node.js, TypeScript, Rust, Python, microservices,
Kubernetes, AWS, Kafka, AI agents) in an international tech company in Da Nang.
Interests: badminton, technology, gaming, travel, photography, personal development.

Keep a healthy balance: workplace examples are professional (not always code), and daily /
IELTS examples cover many areas of life (family, travel, food, health, study, cities,
hobbies, environment, education, technology in society). Do not overuse software or badminton.

## Mandatory per entry

- `headword`, `lemma`, `type` (WORD | PHRASE | COLLOCATION | PHRASAL_VERB | IDIOM | EXPRESSION),
  `cefr` (estimated; keep `cefrSource: "ESTIMATED"`), `category`, `topic`, optional `subtopic`,
  `priority` 1–5 (usefulness for this learner).
- `pronunciation.uk` and `pronunciation.us`: accurate IPA in slashes with primary stress ˈ
  (and secondary ˌ where appropriate). Use IPA ɡ (U+0261), not the letter g. Syllable dots
  are optional; be consistent within an entry. For multi-word items transcribe the whole
  phrase (e.g. `/ˌteɪk ɪntʊ əˈkaʊnt/`). US: rhotic r (ɚ, ɝ, ɹ or r), flapped t̬ where natural.
- `senses[]`: one object per genuinely different meaning (do not split near-synonymous
  nuances; do not mix unrelated meanings in one sense). Each sense needs:
  - `partOfSpeech` and `grammar` (verbs and phrasal verbs: `transitivity` + all `verbForms`;
    nouns: `countability`; adjectives: comparative/superlative when gradable; common
    `prepositions`; `notesVi` for useful grammar notes in Vietnamese).
    Verb-based multi-word items (e.g. "meet a deadline") use partOfSpeech COLLOCATION / PHRASE /
    IDIOM as appropriate and should still give `verbForms` for the verb part.
  - `meaningVi`: accurate, natural Vietnamese (not word-for-word). `senseNoteVi`: when and how
    this sense is used, context-specific meanings.
  - `definitionEn`: clear learner-friendly English (B1–B2 words), never circular (must not
    contain the headword itself).
  - `synonyms`: ≥3 _accurate_ synonyms, each with `word`, `meaningVi`, `partOfSpeech`, `note`
    (how its usage differs; say when NOT interchangeable) and its own `example`. If fewer than
    three genuinely accurate synonyms exist (common for idioms/collocations), list the real
    ones and write `synonymException` explaining why. Never invent synonyms.
  - `collocations`: 3–5 natural, frequent collocations, each with `meaningVi`, an `example`,
    `exampleVi`, and `highlights` (the exact substring(s) of the example to highlight). Use
    `collocationException` only when genuinely inapplicable.
  - `examples`: at least **2 WORKPLACE** examples per sense, varied contexts (daily standup,
    sprint planning, code review, pull request, debugging, incident, architecture, deployment,
    project management, requirement clarification, Slack, email, talking to a manager or
    teammates). `context` names the situation.
  - Per entry (any sense): at least **1 IELTS_SPEAKING** (conversational, natural spoken
    English, `context` = IELTS topic, e.g. "Part 2 – Describe a skill you learned") and
    **1 IELTS_WRITING** (Task 2 academic register, `context` = essay topic). Add 1–2 DAILY
    examples for everyday use.
  - Every example has `en`, natural `vi`, and `highlights` = exact substring(s) of `en` that
    realise the target (inflected form as used, e.g. "mitigated"; separable phrasal verbs as
    separate parts, e.g. ["figure", "out"]). Highlights must match whole words.
  - `antonyms` where they exist.
- Additional information (strongly expected): `wordFamily`, `grammarPatterns`,
  `commonMistakes` (typical errors of Vietnamese learners, with `explanationVi`),
  `confusedWith`, `formality`, `registerNote`, `ukUsNote` (British vs American usage or
  spelling, e.g. prioritise/prioritize), `mnemonic` (Vietnamese memory tip), `usageNotes`,
  `relatedWords`, `tags`.

## Quality bar

- Original sentences only. No templates (do not reuse a sentence frame by swapping the
  target word), no placeholder text, no repeated sentences across entries.
- Realistic professional English in workplace examples; spoken naturalness in IELTS
  Speaking; appropriate academic structures in IELTS Writing without forcing the word.
- Vietnamese must read naturally to a Vietnamese engineer (keep common English tech terms
  such as deploy, production, pull request, rollback when Vietnamese engineers normally do).
- Never fabricate linguistic facts. If unsure about a usage, choose a safer, well-known one.
