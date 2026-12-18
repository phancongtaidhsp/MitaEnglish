# Verification report

> **Scope:** this report covers the single-user app as re-verified on 2026-12-16, before multi-user accounts.
> Multi-user phase 1 verification (auth, data isolation, upgrade of the real database) is recorded in
> `docs/PROGRESS.md` → "Multi-user phase 1".

_Date: 2026-12-16 (re-verified after the spec re-audit) · macOS 14.7 (arm64) · Node 22.23 · pnpm 10.32_

## Command results

| Command                 | Result                                                                                                                                             |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install`          | ✅                                                                                                                                                 |
| `pnpm db:generate`      | ✅ Prisma Client 7.10.1 generated                                                                                                                  |
| `pnpm db:migrate`       | ✅ 2 migrations (schema + integrity triggers)                                                                                                      |
| `pnpm db:seed`          | ✅ idempotent: 2nd run → 0 created / all unchanged; learner edits kept                                                                             |
| `pnpm db:validate`      | ✅ 106/106 READY, 152 senses, 852 examples, 0 duplicates, 0 warnings                                                                               |
| `pnpm typecheck`        | ✅ 0 errors (strict mode)                                                                                                                          |
| `pnpm lint`             | ✅ 0 errors, 0 warnings                                                                                                                            |
| `pnpm format:check`     | ✅                                                                                                                                                 |
| `pnpm test`             | ✅ 119 unit tests (13 files)                                                                                                                       |
| `pnpm test:integration` | ✅ 89 integration tests (8 files, isolated DB, mocked AI)                                                                                          |
| `pnpm build`            | ✅ production build, no warnings (Turbopack whole-project tracing warning fixed)                                                                   |
| `pnpm test:e2e`         | ✅ 20 Playwright tests (incl. replace restore, learning-screen actions, visual capture: 12 pages × 4 viewports, light + dark, overflow assertions) |
| `docker compose build`  | ✅ image `vocabflow:local` (1.4 GB; better-sqlite3 compiled in the deps stage)                                                                     |
| `docker compose up -d`  | ✅ healthy; migrations + idempotent seed (106 created) on first start; port bound to 127.0.0.1:3000 only                                           |

## Acceptance checklist

| Item                                                                                                                                                                                            | Status                                                                                                                                           | Evidence                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Runs locally                                                                                                                                                                                    | ✅                                                                                                                                               | `pnpm start` on http://127.0.0.1:3000                                                      |
| Polished, responsive interface                                                                                                                                                                  | ✅                                                                                                                                               | `docs/screenshots/` (72 images), overflow checks at 1440/1280/768/390 px                   |
| Core learning without an AI key                                                                                                                                                                 | ✅                                                                                                                                               | E2E `05-no-ai.spec.ts` (separate server with no credentials)                               |
| SQLite persists across restarts                                                                                                                                                                 | ✅ local file DB · ✅ Docker: a favorite + review survived `docker compose restart` and `down`/`up` recreation (seed on recreate: 106 unchanged) |
| ≥ 100 complete seed entries; every READY entry has IPA, POS, Vietnamese, definition, synonyms/exception, collocations/exception, workplace, IELTS Speaking & Writing examples with translations | ✅                                                                                                                                               | validator + `docs/SEED_QUALITY_REPORT.md` + DB trigger (READY requires completeness 100)   |
| Pronunciation playback                                                                                                                                                                          | ✅ in Chromium (Web Speech API); accent availability shown; depends on installed voices                                                          |
| FSRS correctly implemented; recognition & production independent                                                                                                                                | ✅                                                                                                                                               | unit `fsrs.test.ts`, integration `review.test.ts`                                          |
| Daily sessions complete & resume                                                                                                                                                                | ✅                                                                                                                                               | integration `session.test.ts`, E2E `03-learning.spec.ts`                                   |
| Review history persists; undo                                                                                                                                                                   | ✅                                                                                                                                               | integration + E2E                                                                          |
| Active recall exercises                                                                                                                                                                         | ✅                                                                                                                                               | 23 types, unit `exercises.test.ts` + `learning-gaps.test.ts`, E2E practice test            |
| Weak vocabulary detection                                                                                                                                                                       | ✅                                                                                                                                               | unit rules + E2E weak-word test                                                            |
| AI integration, caching, usage tracking                                                                                                                                                         | ✅ **mock only**                                                                                                                                 | integration `ai-import-backup.test.ts`; no live AI call was made (no key provided)         |
| Statistics reflect real activity                                                                                                                                                                | ✅                                                                                                                                               | E2E statistics test                                                                        |
| Backup & restore                                                                                                                                                                                | ✅                                                                                                                                               | integration (replace/merge/validation/regression) + E2E (download + merge restore via UI)  |
| Desktop & mobile layouts                                                                                                                                                                        | ✅                                                                                                                                               | visual spec + mobile E2E                                                                   |
| Docker deployment                                                                                                                                                                               | ✅                                                                                                                                               | build, healthcheck, pages 200, AI reported unavailable without a key, persistence verified |
| No placeholder buttons / fake data                                                                                                                                                              | ✅                                                                                                                                               | all controls wired; real DB contains only seed content                                     |
| Documentation                                                                                                                                                                                   | ✅                                                                                                                                               | `README.md`, `CLAUDE.md`, `docs/*`                                                         |

## Re-audit against the original specification (2026-12-16)

Three independent read-only audits compared every bullet of spec §4–§27 with the code (not with these docs).
They found 3 data-integrity bugs, about 10 logic bugs and about 35 partial or missing features. All were fixed, each
with tests; the full list is in `docs/PROGRESS.md`. Two more bugs were found and fixed during verification:

- The collocation fill-merge could pair an example sentence with another sentence's translation.
- Escape in a dialog also triggered "Leave session". The new E2E test caught this one.

After the fixes, the screenshots of the changed pages were inspected (dashboard, statistics, roadmap; desktop
and mobile), and one layout polish was applied.

## Independent reviews

- **Code review** (independent agent, read-only): 12 findings; all addressed with regression tests where
  applicable — merge-restore cascade skip (high), sessions stuck after deleting/archiving a word (high),
  answer leakage via `headword` for choose-the-word questions, duplicate exercise submissions (double XP),
  daily review limit / learning-card starvation, failed AI calls not counted in budgets, undo conflicting with a
  later review, matching recording unstudied words and ambiguous labels, `resolveCard` fallback, concurrent
  daily-session creation, DST-at-midnight day start; sense removal now asks for confirmation.
- **Linguistic review** (3 independent AI reviewers over all 106 entries): 26 corrections; entries marked
  `AI_REVIEWED`. Open points for a human in `content/seed/REVIEW_NOTES.md`.

## Docker verification

First delivery: the build failed while the Docker Desktop VM disk was full. After `docker builder prune`, it
failed again because better-sqlite3 has no prebuilt binary for this Node/arm64 combination. The Dockerfile now
installs `python3 make g++` in the dependency stage, and OpenSSL in the base image for Prisma's migration
engine.

Re-verified after the re-audit (2026-12-16). The `vocabflow-data` volume did not exist beforehand, so no user
data was involved.

- `docker compose build`: ✅
- Startup: container healthy; migrations applied; seed created 106 entries.
- Port binding: `127.0.0.1:3000` only.
- Pages: `/`, `/learn`, `/review`, `/practice`, `/library`, `/tutor`, `/roadmap`, `/stats`, `/settings`,
  `/weak` and `/import` all return 200.
- New endpoints: `/api/stats/calendar` and `/api/tutor/quizzes` respond.
- AI status without a key: reported as "No OPENAI_API_KEY is configured".
- Persistence: a favourite and a new learning path survived `docker compose restart` and `down`/`up`
  recreation. The seed re-run on recreation reported "0 created, 0 updated, 106 unchanged".
- Cleanup: the verification container and volume were removed afterwards (`down -v`), so the next
  `docker compose up -d` starts clean.

## Known limitations

- **Live AI not verified**: only mocked responses were tested. Configure `OPENAI_API_KEY` + `OPENAI_MODEL`
  and token prices, then try a single "Complete with AI" to verify.
- Budget checks read spend before each call; many concurrent AI requests could slightly exceed a budget.
- Without token prices, AI costs show as "unknown"; if a budget is set (the `.env.example` default sets
  $1/day and $10/month), paid AI requests are blocked until prices are entered or the budget is cleared.
- The AI provider is OpenAI-compatible only (any compatible base URL works). Other provider APIs need a new
  `AIProvider` implementation.
- Keyboard shortcuts can be switched on or off (and are listed in the app) but not remapped.
- Bulk AI completion skips sections the learner edited by hand; use the per-entry AI preview to change those.
- Learning paths are sequences of topics/categories. "Continue path" starts a topic session for the first step
  with READY unlearned words; steps with no entries ("empty") or only incomplete/unavailable ones ("waiting")
  are skipped until content is added.
- The new UI (learning paths dialogs, month calendar, tutor save dialog, weak-word study panel) was checked by
  tests and page-level screenshots, not by a manual walkthrough of every dialog on a phone.
- Speech synthesis/recognition depend on the browser (recognition: Chrome/Edge; may use a cloud service).
  Transcript comparison is not a phonetic pronunciation assessment.
- One UK/US IPA pair per entry; noun/verb stress differences (delegate, advocate) are in notes.
- CEFR levels are estimates; seed content is AI-authored and AI-reviewed, not human-verified.
- The interface is English-only (explanations can be Vietnamese); reminders work only while the app is open
  (plus a downloadable .ics calendar reminder).
- Removing a sense deletes its cards and review history (confirmation required).
- No authentication: bind to localhost only (default), never expose publicly.
