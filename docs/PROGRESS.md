# VocabFlow — Progress

_Last updated: 2026-12-16 (re-audit and gap closure)_

## Current phase

All phases complete. After the first delivery, the implementation was **re-audited against the original
specification** (every bullet of §4–§27, checked in code rather than in these docs). The gaps found were fixed,
tested and re-verified; results are in `docs/VERIFICATION_REPORT.md`.

## Re-audit (2026-12-16): what was found and fixed

The earlier "all done" claim was partly wrong. The test suite was green, but these problems were untested:

**Data-integrity bugs**

- Import "merge existing" replaced a READY entry's meaning/grammar/examples with a flat CSV row. It now uses a
  fill-only merge (`fillMissing`) that never replaces or removes content.
- Bulk AI enrichment overwrote populated sections despite saying "empty sections only". It now fills only
  empty or failing sections and skips the AI call when there is nothing to fill.
- AI/import changes did not reset `HUMAN_VERIFIED`, and re-seeding overwrote the learner's verification.
  Both are fixed.
- Bulk CEFR/category/priority edits did not recompute content status. Fixed, and all entries are revalidated
  after each seed run.
- The collocation merge could pair an example with a translation of a different sentence. Guarded and tested.

**Logic bugs**

- The session summary under-counted XP because exercise XP was never counted.
- The interval shown on a rating button could differ from the one applied, because the FSRS fuzz was seeded
  by time.
- The P key played the answer on production cards before reveal.
- Cmd/Ctrl+Z inside the answer field undid the previous review instead of the text.
- A collocation card could fall back to showing the full answer sentence.
- Escape closed a dialog _and_ opened "Leave session".
- Multiple-choice mistakes were stored as an option index (shown as `"2"`); the option text is now stored.
- Weak flags never decayed for untouched words, and changing the rules did not reclassify words. Both now
  refresh.
- Achievements were unlocked while gamification was off.
- A budget set without token prices was silently not enforced. Paid requests are now blocked.
- `</untrusted_text>` inside imported text could break out of the prompt wrapper, and the term was outside it.

**Missing or partial features, now implemented**

- **Daily session:** step 5 now has daily-conversation and IELTS exercises, plus workplace sentence
  completion (3 new exercise types).
- **Learning screen:** favourite, "Practise more" and previous/next navigation.
- **AI tutor:**
  - structured "generate a complete entry" and "evaluate my sentence" tasks;
  - recently learned words as real context;
  - "Save example";
  - saving an explanation to a chosen word;
  - saved quizzes are listed and reused instead of being duplicated.
- **Speech and practice:**
  - spoken recall for typed-recall and collocation exercises, with recognition following the preferred accent;
  - adaptive difficulty in Practice;
  - reason-based remedial exercises for weak words;
  - a real reading-comprehension question;
  - AI reading answers saved to history.
- **Weak Words page:** trend, dated mistakes, and study content that works without AI (definition, memory tip,
  extra examples, common mistakes). It also shows confusions recorded from your own answers.
- **Library:**
  - bulk CEFR/category/priority editing;
  - collections can be renamed and deleted, and entries removed from them;
  - an overall-accuracy filter;
  - a "recently introduced" sort;
  - milestones and a history timeline on the detail page;
  - AI completion of CSV/JSON import drafts.
- **Roadmap:** subtopics, all topics shown, editable targets, custom learning paths.
- **Gamification and stats:** weekly goal, month calendar and personal records; the "All time" filter is no
  longer capped at 366 days; dashboard suggests weak-word practice alongside other work.
- **Reminders and preferences:** reminders use the learning timezone; preferred topics guide new-word
  selection and AI prompts.
- **Error handling:** loading and error states for session/review routes, plus a global error page.
- **Build and lint:**
  - the Turbopack whole-project tracing warning is fixed;
  - all lint warnings are cleared (now 0 errors, 0 warnings).

**Tests added**

- Unit tests:
  - AI provider validation with stubbed `fetch`;
  - FSRS fuzz, due dates and sibling independence;
  - adaptive selection, context exercises, reading comprehension and untrusted escaping;
  - fill-only merge, weekly goal, calendar, records and path progress.
- Integration tests:
  - session gaps and tutor structured tasks;
  - budgets (monthly and unpriced) and invalid AI output;
  - progress refresh, gamification switch and reading answers;
  - library content, roadmap paths and stats.
- E2E tests: replace-restore, "Practise more", the previous-words dialog, and Escape behaviour.

## Blockers

None.

## Known issues / limitations

See "Known limitations" in `docs/VERIFICATION_REPORT.md`. Live AI is still unverified; no key was provided
and no paid call was made.

## Next actions

1. Human linguistic verification of the seed: Library → entry → "I checked this entry". Then resolve the notes
   in `content/seed/REVIEW_NOTES.md`.
2. Optional: configure an AI key, model and token prices, then verify live AI with one small, authorised
   request.
3. Grow the dataset towards the 2,400-entry roadmap: import, or `scripts/ai-generate-batch.ts` in small,
   budgeted batches.
