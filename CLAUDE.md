# VocabFlow — guide for AI coding sessions

Personal English vocabulary learning app for one Vietnamese backend engineer (B1–B2 → C1, IELTS 6.5–7.5).
Local-only, no auth, SQLite. Spaced repetition (FSRS), active recall, contextual practice, optional AI tutor.

Read `AGENTS.md` too: this is Next.js 16 — check `node_modules/next/dist/docs/` before using unfamiliar APIs.

## Continue a previous session

1. Read `docs/PROGRESS.md` (current state, known issues, next actions) and `docs/DECISIONS.md`.
2. `pnpm install && pnpm db:setup` (idempotent), then `pnpm verify` to confirm a green baseline.
3. Manual QA uses a **separate database**: `pnpm db:setup:qa && pnpm dev:qa` (port 3001, mocked AI). Never test on `data/vocabflow.db`.
4. Update `docs/PROGRESS.md` when you finish a chunk of work.

## Commands

| Task                                       | Command                                                                                  |
| ------------------------------------------ | ---------------------------------------------------------------------------------------- |
| Dev server (real data, 127.0.0.1:3000)     | `pnpm dev`                                                                               |
| QA dev server (data/qa.db, mock AI, :3001) | `pnpm db:setup:qa && pnpm dev:qa`                                                        |
| First setup                                | `pnpm install && pnpm db:setup`                                                          |
| Prisma client / migrations                 | `pnpm db:generate`, `pnpm db:migrate` (deploy), `pnpm db:migrate:dev` (create)           |
| Seed (idempotent)                          | `pnpm db:seed`                                                                           |
| Validate seed content                      | `pnpm db:validate` (`--verbose`), report: `pnpm db:report`                               |
| Types / lint / format                      | `pnpm typecheck`, `pnpm lint`, `pnpm format`                                             |
| Unit / integration tests                   | `pnpm test`, `pnpm test:integration` (`INTEGRATION_DB_NAME=x.db` for a separate test DB) |
| E2E (builds if needed)                     | `pnpm test:e2e` (visual capture: `pnpm test:visual`)                                     |
| Everything except E2E                      | `pnpm verify`                                                                            |
| Docker                                     | `docker compose up -d --build`                                                           |

## Architecture conventions

- Modular monolith. Domain logic lives in `src/server/**` (server-only) and pure, testable logic in `src/lib/**`.
  React components (`src/components/**`, `src/app/**`) are presentation only.
- Route handlers: `src/app/api/**/route.ts`, always wrapped with `route()` from `src/server/http.ts`
  (central error mapping) and bodies validated with Zod via `readJson()`.
- Every mutating service runs inside `withWriteLock()` (`src/server/write-lock.ts`, re-entrant) and
  uses `prisma.$transaction` when it touches several tables. Reason: the SQLite adapter uses one connection.
- Pages are dynamic (`export const dynamic = "force-dynamic"`); `cacheComponents` is disabled on purpose.
- Prisma 7 client is generated to `src/generated/prisma` (gitignored) — import from `@/generated/prisma/client`.
- Dates are stored in UTC; learning days are computed in the configured timezone (`src/lib/time.ts`).
  Client components format dates with `src/lib/format.ts` (explicit timezone) to avoid hydration mismatches.
- Logs never contain learner content or secrets (`src/server/logger.ts`).

## Coding standards

TypeScript strict, no unnecessary `any`, small modules, Zod at every boundary, typed API contracts,
loading/empty/error states for every page, no placeholder UI, no TODOs in core features.

## Mandatory vocabulary content rules (product-critical)

The canonical document is `src/lib/vocabulary/schema.ts`; completeness rules are in
`src/lib/vocabulary/completeness.ts`. An entry is **READY** (learnable) only when it has: headword, CEFR
(estimated), topic, UK + US IPA, and for every sense: part of speech (+ verb forms/transitivity for verbs,
countability for nouns), Vietnamese meaning, non-circular English definition, ≥3 complete synonyms (or a
justified exception), ≥3 collocations with example + translation + highlight (or exception), ≥2 workplace
examples; plus ≥1 IELTS Speaking and ≥1 IELTS Writing example per entry. Every example has a Vietnamese
translation and highlights that occur in the sentence. A DB trigger forbids READY with completeness < 100.

- Content status (DRAFT/INCOMPLETE/READY/ARCHIVED) is separate from learning status.
- Provenance is tracked per section; manually edited sections are never overwritten by AI unless the
  learner explicitly chooses to in the preview.
- AI content is never marked as verified. `HUMAN_VERIFIED` only via the learner's own action.
- Seed entries: one JSON per entry in `content/seed/entries/**`; follow `content/seed/AUTHORING_GUIDE.md`
  and run `pnpm db:validate` before committing.

## Learning engine essentials

- FSRS via ts-fsrs 5.4.2 (FSRS-6). Two independent cards per sense: RECOGNITION and PRODUCTION.
- Reviews are idempotent (`clientRequestId`), optimistic-locked (`version`), atomic, undoable (snapshot).
- Practice attempts never change FSRS state. Learning status/weak rules: `src/server/progress/classification.ts`
  (refreshed daily and on rule changes: `src/server/progress/refresh.ts`). Adaptive/remedial selection: `src/lib/practice/adaptive.ts`.
- Merges of imported or AI content are fill-only (`fillMissing` in `src/lib/vocabulary/sections.ts`): never replace existing content.
- Before claiming a feature is done, check it against the original spec in code; `docs/PROGRESS.md` records the 2026-12-16 re-audit.
- AI is optional. Core learning must work without `OPENAI_API_KEY`. Tests use `AI_PROVIDER=mock`.
  Never make paid AI calls without the user's explicit authorization.
