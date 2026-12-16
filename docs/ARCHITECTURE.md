# Architecture

VocabFlow is a **modular monolith**: one Next.js 16 application (App Router) that serves the UI and a JSON
API, with domain services running server-side against a local SQLite database through Prisma 7.

```mermaid
flowchart LR
  subgraph Browser
    UI[React 19 pages & client components]
    Speech[Web Speech API<br/>synthesis + recognition]
  end
  subgraph Next.js server
    Pages[Server components<br/>src/app/**/page.tsx]
    API[Route handlers<br/>src/app/api/**]
    Domain[Domain services<br/>src/server/**]
    Lib[Pure logic<br/>src/lib/**]
    AI[AI orchestration<br/>src/server/ai]
  end
  DB[(SQLite<br/>data/vocabflow.db)]
  LLM[(OpenAI-compatible API<br/>optional)]
  UI -- fetch JSON --> API
  UI --> Speech
  Pages --> Domain
  API --> Domain
  Domain --> Lib
  Domain --> DB
  Domain --> AI --> LLM
  AI --> DB
```

## Layers

| Layer           | Location                                 | Responsibility                                                                                                                                                          |
| --------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pages           | `src/app/(app)/**`, `src/app/(focus)/**` | Server components fetch data via domain services and render; `(focus)` is the distraction-free session layout.                                                          |
| API             | `src/app/api/**/route.ts`                | Thin handlers: `route()` wrapper (central error mapping), Zod validation (`readJson`), call one service.                                                                |
| Domain services | `src/server/**`                          | Business logic with database access: vocabulary, SRS, sessions, practice, progress, AI, import, backup, stats, roadmap, settings. `import "server-only"` guards them.   |
| Pure logic      | `src/lib/**`                             | Framework-free, unit-tested: content schema & completeness, highlighting, grading, exercise generation, time, gamification rules, filters. Shared by server and client. |
| UI components   | `src/components/**`                      | Presentation and interaction only; call the API through `src/lib/client/api.ts`.                                                                                        |

## Module map

| Module                  | Key files                                                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Vocabulary              | `lib/vocabulary/{schema,completeness,sections,highlight,filters,constants}.ts`, `server/vocabulary/{repository,mapper,queries}.ts` |
| Spaced repetition       | `server/srs/{fsrs,review-service,review-view}.ts`                                                                                  |
| Sessions                | `server/session/{service,card-view,types}.ts`                                                                                      |
| Practice                | `lib/practice/{generators,grading,types,random}.ts`, `server/practice/{content,grade,attempts}.ts`                                 |
| Progress & gamification | `server/progress/{classification,service}.ts`, `lib/gamification.ts`                                                               |
| Auth & admin            | `server/auth/{session,cookies,accounts,google,password,setup-code,admin,current-user,constants}.ts`, `src/proxy.ts`                |
| AI                      | `server/ai/{config,provider,openai,mock,runtime,prompts,schemas,services,tutor}.ts`                                                |
| Import / backup         | `server/import/service.ts`, `server/backup/service.ts`, `lib/csv.ts`                                                               |
| Stats / roadmap         | `server/stats/service.ts`, `server/roadmap/service.ts`                                                                             |
| Seed                    | `content/seed/entries/**`, `server/seed/{load-seed,run-seed}.ts`, `prisma/seed.ts`, `scripts/validate-seed.ts`                     |

## Cross-cutting concerns

- **Validation** — Zod schemas at every boundary (API bodies, settings, content documents, backups, AI outputs).
- **Errors** — `AppError` / `AIError` → consistent `{ error: { code, message } }` responses (`server/errors.ts`, `server/http.ts`).
- **Transactions & concurrency** — the SQLite driver adapter uses a single connection; all writes go through
  `withWriteLock()` (re-entrant, AsyncLocalStorage) and multi-table writes use `prisma.$transaction`.
  Reviews add idempotency keys and optimistic locking.
- **Time** — UTC storage, learning days computed in the configured IANA timezone (`lib/time.ts`).
- **Logging** — structured JSON lines; no learner content or secrets (`server/logger.ts`).
- **Authentication & authorization** — multi-user accounts written in-house (`server/auth/**`): email + password
  (scrypt) and Google OAuth/OIDC, database sessions (`AuthSession`, `vf_session` httpOnly cookie), roles ADMIN /
  USER and a per-user AI grant. Every API route uses `route()` / `adminRoute()` / `publicRoute()`
  (`server/http.ts`), every page `requirePageUser()`; services take the user (actor) first and filter by it.
  Vocabulary is either shared (admin-curated, `ownerScope = "shared"`) or private to its owner
  (`server/vocabulary/access.ts`); learner state is always per user. The route-by-route isolation suite
  (`tests/integration/isolation.*`) checks that no user can read or change another user's data.
- **Security** — bound to 127.0.0.1 by default (put a TLS proxy in front and set `APP_URL` before exposing it),
  same-origin check on every write (CSRF), Secure cookies on `https://`, secrets only in env, imported text
  treated as untrusted in prompts, privacy confirmation before sending text to AI, security headers in
  `next.config.ts`.
- **Rendering** — all app pages are dynamic (`force-dynamic`); `cacheComponents` is disabled (see DECISIONS).

## Request flow examples

**Submitting a review**: `Flashcard` → `POST /api/review` → `submitReview()` → write lock → transaction
{ optimistic card update, `ReviewLog` with previous snapshot, `DailyProgress`, `XpEvent`, `VocabularyProgress`
recompute, achievements } → response with next due date.

**Daily session**: `POST /api/sessions {type: DAILY}` → `startDailySession()` plans workload, picks new words,
generates exercises deterministically and persists `LearningSession` + ordered `LearningSessionItem`s →
the runner fetches `GET /api/sessions/:id` (current item, public payload only) and posts item actions.
