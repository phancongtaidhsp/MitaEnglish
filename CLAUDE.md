# VocabFlow — guide for AI coding sessions

English vocabulary learning app for Vietnamese engineers (B1–B2 → C1, IELTS 6.5–7.5), built first for one
learner and now **multi-user**: email + password and Google sign-in, roles USER/ADMIN, AI only for admins and
users granted it, every piece of learner data owned by one user; sign-in limits, email confirmation and reset,
account deletion (phase 2). SQLite by default (bound to 127.0.0.1); PostgreSQL when `DATABASE_URL` is
`postgres://…` — the AWS target (phase 3, `docs/DEPLOY_AWS.md`; nothing is deployed). Spaced repetition
(FSRS), active recall, contextual practice, optional AI tutor. Design:
`docs/superpowers/specs/2026-12-16-multi-user-auth-design.md`.

Read `AGENTS.md` too: this is Next.js 16 — check `node_modules/next/dist/docs/` before using unfamiliar APIs.

## Continue a previous session

1. Read `docs/PROGRESS.md` (current state, known issues, next actions) and `docs/DECISIONS.md`.
2. `pnpm install && pnpm db:setup` (idempotent), then `pnpm verify` to confirm a green baseline.
3. Manual QA uses a **separate database**: `pnpm db:setup:qa && pnpm dev:qa` (port 3001, mocked AI). Never test on `data/vocabflow.db`.
   Every page needs a session: sign up on `/register`, then make that account admin with
   `DATABASE_URL=file:./data/qa.db pnpm admin:promote <email>`; register more users to test isolation.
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
| Validate grammar lessons                   | `pnpm grammar:validate [files]` (guide: `content/grammar/AUTHORING_GUIDE.md`)            |
| Types / lint / format                      | `pnpm typecheck`, `pnpm lint`, `pnpm format`                                             |
| Unit / integration tests                   | `pnpm test`, `pnpm test:integration` (`INTEGRATION_DB_NAME=x.db` for a separate test DB) |
| E2E (builds if needed)                     | `pnpm test:e2e` (visual capture: `pnpm test:visual`)                                     |
| Everything except E2E                      | `pnpm verify`                                                                            |
| Make an existing account admin             | `pnpm admin:promote <email>`                                                             |
| Docker                                     | `docker compose up -d --build`                                                           |
| PostgreSQL schema after a schema change    | `pnpm db:schema:pg` (then add a PostgreSQL migration, see `docs/DEPLOY_AWS.md` §6)       |
| Integration tests on PostgreSQL            | `INTEGRATION_DATABASE_URL=postgresql://…/throwaway pnpm test:integration:pg` (wipes it)  |
| Copy SQLite data into PostgreSQL           | `SOURCE_DATABASE_URL=file:… TARGET_DATABASE_URL=postgresql://… pnpm db:copy-to-pg`       |

## Architecture conventions

- Modular monolith. Domain logic lives in `src/server/**` (server-only) and pure, testable logic in `src/lib/**`.
  React components (`src/components/**`, `src/app/**`) are presentation only.
- Route handlers: `src/app/api/**/route.ts`, always wrapped by one of the helpers in `src/server/http.ts`
  (same-origin check for writes, session lookup, central error mapping); bodies validated with Zod via `readJson()`:
  - `route()` — the default: requires a signed-in user (401 otherwise) and passes it to the handler;
  - `adminRoute()` — admins only (403 for a USER);
  - `publicRoute()` — works without a session (`user` may be null); only the sign-in flow and `/api/auth/me`.
- Pages: every page under `(app)`/`(focus)` calls `requirePageUser()` (or `requirePageAdmin()`, which answers 404
  to non-admins); `src/proxy.ts` only redirects cookie-less requests to `/login?next=…`.
- Every mutating service runs inside `withWriteLock()` (`src/server/write-lock.ts`, re-entrant) and
  uses `prisma.$transaction` when it touches several tables. Reason: the SQLite adapter uses one connection;
  on PostgreSQL the lock is also a database advisory lock, so several app instances write one at a time.
  Scripts that write must call `closeWriteLockConnection()` at the end (or Node never exits on PostgreSQL).
- **Two databases, one codebase.** `prisma/schema.prisma` is the only schema you edit;
  `prisma/postgres/schema.prisma` is generated (`pnpm db:schema:pg`, checked by a unit test). Each has its own
  migrations (`prisma/migrations`, `prisma/postgres/migrations`): a schema change needs both. Write queries that
  behave the same on both: `containsText()` for case-insensitive search and `jsonKeyEquals()` for JSON filters
  (`src/server/db-text.ts`), `sameJson()` to compare stored JSON (PostgreSQL `jsonb` reorders keys), no raw SQL.
  Run `pnpm test:integration:pg` against a throwaway PostgreSQL before calling database work done.
- Pages are dynamic (`export const dynamic = "force-dynamic"`); `cacheComponents` is disabled on purpose.
- Prisma 7 client is generated to `src/generated/prisma` (gitignored) — import from `@/generated/prisma/client`.
- Dates are stored in UTC; learning days are computed in the user's configured timezone (`src/lib/time.ts`).
  Client components format dates with `src/lib/format.ts` (explicit timezone) to avoid hydration mismatches.
- Logs never contain learner content, emails, passwords, tokens, cookies or other secrets (`src/server/logger.ts`).

## Users and data ownership (multi-user rules)

- **User first, filter every query.** Every exported service function that reads or writes learner data takes
  the user as its first parameter — `userId: string` when it only scopes data, `actor: Actor` when it also needs
  the role or AI permission — and filters every query by it. Lookups by id use `findFirst({ where: { id, userId } })`
  or the composite unique, never "fetch by id, compare afterwards"; a missing or foreign row throws `notFound()`
  (404, never 403, so ids of other users are not revealed). Callers pass the user along; no global,
  AsyncLocalStorage or implicit "current user" below the route/page layer.
- **Vocabulary is shared or private** (`ownerScope = "shared"` or the owner's id). Use the helpers in
  `src/server/vocabulary/access.ts` (`visibleVocabularyWhere`, `canEditContent`, `assertContentEditable`,
  `assertSharedRemovable`). Shared content is admin-only to edit, and shared entries or senses that anyone has
  cards or reviews on cannot be deleted (archive instead). Per-learner state (status, favourite, notes, queue)
  lives in `VocabularyProgress`, never on `Vocabulary`.
- **AI** goes through `src/server/ai/runtime.ts`, which calls `requireAiAccess(actor)` first
  (`ADMIN || aiAccess`, else 403 `AI_NOT_ALLOWED`). Provider, model, prices and budgets are system settings
  (`src/server/settings/system.ts`, admin only); budgets are system-wide; caches and usage logs are per user.
- Learning days use the user's own timezone setting.
- **Every new API route needs an isolation-manifest entry** in `tests/integration/isolation.manifest.ts`
  (`public`, `admin`, `own-list` or `by-id`); `tests/integration/isolation.test.ts` enumerates
  `src/app/api/**/route.ts` and fails for any handler without one.
- Auth code lives in `src/server/auth/**` (self-written: scrypt, DB sessions in the `vf_session` cookie, Google
  OAuth over `fetch`). Read `docs/DECISIONS.md` (#29–#33) before changing it.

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
- AI content is never marked as verified. `HUMAN_VERIFIED` only via a person's own action (an admin for shared entries).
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
