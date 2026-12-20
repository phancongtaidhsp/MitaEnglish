# Batch authoring brief (seed expansion to 2,400 entries)

You write complete VocabFlow seed entries for a list of words you are given. Each entry is one JSON file;
every file must end up **complete (READY)** in the project's validator. Repo root:
`/Users/taiphan/Desktop/PersonalityProjects/MitaEnglish`.

## Read first (in this order)

1. `content/seed/AUTHORING_GUIDE.md` — learner profile, mandatory content, quality bar. Follow it exactly.
2. `content/seed/entries/workplace/mitigate.json` — the canonical example: match its depth and structure.
3. One existing entry of the same category as your words (its folder is in your file paths).
4. If a field's shape is unclear: `src/lib/vocabulary/schema.ts` (the document schema) and
   `src/lib/vocabulary/completeness.ts` (what makes an entry READY).

## For each word you are given

- Write the file at exactly the `file` path given, using the given `headword` (exact spelling), `type`,
  `cefr` (with `"cefrSource": "ESTIMATED"`), `category`, `topic`, `subtopic` (if given) and `priority`.
  You may correct an obviously wrong `type` or `cefr`, and say so in your report.
- If the word is not genuine, natural English, or duplicates an existing entry in meaning and form, do
  **not** write it: list it in your report as skipped, with the reason.
- All content original: no sentence copied from another entry, no templated sentence frames.

## Validate before you finish

```bash
pnpm -s tsx scripts/validate-seed.ts <your file 1> <your file 2> ...   # your files: all must be READY
pnpm -s db:validate                                                     # whole seed: duplicates across entries
```

Fix every error in **your** files (structure, incomplete, duplicate sentence, duplicate headword) until both
commands report no blocking problems for them. Fix warnings when it makes linguistic sense. If
`db:validate` reports a problem in a file that is not yours, ignore it (another writer is working on it).

## Rules

- Helper scripts, if you need any: put them in a new folder of your own (e.g. `mktemp -d`), never in a
  shared scratch folder, where other writers' files live.
- Only create or edit your own files. Do not touch any other file, do not run git, do not run the app,
  migrations or tests.
- Never fabricate linguistic facts (IPA, verb forms, collocations, usage). If unsure, choose a safer,
  well-known usage.
- Report back briefly: files written (count), skipped words with reasons, any type/CEFR you corrected, and
  the final summary line of `pnpm -s db:validate`. Do not paste file contents into the report.
