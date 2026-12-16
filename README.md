# VocabFlow

A personal English vocabulary learning app for a Vietnamese-speaking software engineer aiming for C1 and
IELTS 6.5–7.5. It combines FSRS spaced repetition, active recall, contextual practice and an optional AI
tutor — all running locally with SQLite.

![Dashboard](docs/screenshots/dashboard-desktop-light.png)

## Highlights

- **106 complete seed entries** across six roadmap areas — UK/US IPA, Vietnamese meanings, learner-friendly
  definitions, synonyms with usage differences, collocations, workplace + IELTS examples with translations,
  common mistakes, word families, memory tips. Validated automatically (`pnpm db:validate`).
- **Real FSRS scheduling** (ts-fsrs) with independent recognition and production cards, interval previews,
  undo, leech detection, sibling burying and review forecasting.
- **Guided daily session** (~30 min): warm-up → reviews → new words in groups → immediate recall →
  context practice → active production → mistake review → summary. Pause, resume, survive refreshes.
- **Practice Center** with 23 exercise types (multiple choice, cloze, collocations, dictation, error
  correction, matching, reading comprehension, synonyms, word family, workplace/conversation/IELTS sentence
  completion, translation, sentence writing, workplace simulation, IELTS Speaking/Writing, read-aloud and
  spoken recall), with adaptive difficulty per word.
- **Weak-word detection** with transparent, configurable reasons, reason-based remedial practice and study
  material that works without AI; passive vs active vocabulary.
- **AI (optional)**: complete entries, smart import from text, tutor, sentence/translation evaluation,
  reading passages, quizzes — cached, budgeted and never required.
- Dashboard, statistics (month calendar, personal records), roadmap with custom learning paths, placement check,
  gamification (weekly goal, badges), backup/restore, light/dark/system theme, keyboard shortcuts, responsive
  desktop/tablet/mobile layout.

## Quick start (local, macOS)

Requirements: Node.js ≥ 20.9 (tested with 22), pnpm 10.

```bash
pnpm install
pnpm db:setup
pnpm dev
```

Open http://127.0.0.1:3000. Stop with `Ctrl+C`. The database lives in `data/vocabflow.db`.

Production mode: `pnpm build && pnpm start` (also bound to 127.0.0.1:3000).

## Docker

```bash
docker compose up -d --build
```

Open http://127.0.0.1:3000. Stop with `docker compose down` (data is kept in the `vocabflow-data`
volume; `docker compose down -v` would delete it). Migrations and the idempotent seed run on start.

## AI configuration (optional)

Copy `.env.example` to `.env` and set:

```bash
OPENAI_API_KEY=...        # server-side only; never sent to the browser, logged or backed up
OPENAI_MODEL=...          # the model id you want to use
OPENAI_BASE_URL=          # optional, any OpenAI-compatible endpoint
AI_DAILY_BUDGET_USD=1
AI_MONTHLY_BUDGET_USD=10
```

Restart the server. In **Settings → AI provider & budget** enter your provider's token prices so costs can
be estimated and budgets enforced. Without a key, every core feature still works and AI buttons explain
why they are unavailable. AI responses are cached in SQLite; opening a page never triggers an AI call.

## Backups

- **Settings → Backup & data → Download full backup** (or `GET /api/backup`) — one JSON file with
  vocabulary, cards, FSRS state, history, sessions, settings, achievements, notes and collections.
  API keys are never included.
- Restore from the same screen: the file is validated and previewed; choose **Merge** or **Replace**.
  A safety backup of current data is written to `data/backups/` first.
- The SQLite file `data/vocabflow.db` can also be copied while the app is stopped.

## Development

```bash
pnpm typecheck && pnpm lint
pnpm test                # unit
pnpm test:integration    # integration (isolated DB, mocked AI)
pnpm test:e2e            # Playwright (production build, isolated DBs)
pnpm db:validate         # seed content validation
```

Manual testing should use the QA database: `pnpm db:setup:qa && pnpm dev:qa` (port 3001, mocked AI).

Documentation: [`docs/`](docs) — architecture, database design (ER diagram), learning engine, vocabulary
schema, AI architecture, design system, testing, decisions, progress and the verification report.
