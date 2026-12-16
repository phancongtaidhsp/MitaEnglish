# Database design

SQLite via Prisma 7 (`prisma/schema.prisma`, migrations in `prisma/migrations/`). All timestamps are UTC.
The canonical vocabulary document (nested JSON) is stored **normalized**; `src/server/vocabulary/mapper.ts`
converts in both directions.

The database is **multi-user**. Content is either shared (the admin-curated library: `Vocabulary.ownerId = null`,
`ownerScope = "shared"`) or private (`ownerId = ownerScope = <user id>`); every learner table (cards, reviews,
attempts, progress, sessions, settings, XP, achievements, collections, AI data, imports) carries a `userId`.
Migration `20261216082212_multi_user` created the pre-existing data's owner, `legacy-owner` (ADMIN, unclaimed
until someone signs up with the setup code).

## Entity relationships

```mermaid
erDiagram
  User ||--o{ AuthSession : "signed-in devices"
  User ||--o{ OAuthAccount : "Google link"
  User ||--o| UserProfile : "learner profile"
  User ||--o{ Setting : "per-user settings"
  User ||--o{ UserCategoryPref : "roadmap overrides"
  RoadmapCategory ||--o{ UserCategoryPref : ""
  User ||--o{ Vocabulary : "private entries"
  User ||--o{ Collection : owns
  User ||--o{ Flashcard : learns
  User ||--o{ VocabularyProgress : "personal fields"
  RoadmapCategory ||--o{ Topic : groups
  RoadmapCategory ||--o{ Vocabulary : categorises
  Topic ||--o{ Vocabulary : contains
  Vocabulary ||--o{ Pronunciation : "UK/US IPA"
  Vocabulary ||--o{ VocabularySense : has
  Vocabulary ||--o{ WordFamily : has
  Vocabulary ||--o{ UsageNote : "patterns, mistakes, confusables, notes, related"
  Vocabulary ||--o{ VocabularyTag : tagged
  Tag ||--o{ VocabularyTag : ""
  Collection ||--o{ CollectionItem : ""
  Vocabulary ||--o{ CollectionItem : ""
  VocabularySense ||--o{ ExampleSentence : has
  VocabularySense ||--o{ Synonym : has
  VocabularySense ||--o{ Antonym : has
  VocabularySense ||--o{ Collocation : has
  VocabularySense ||--o{ Flashcard : "RECOGNITION + PRODUCTION"
  Vocabulary ||--o{ VocabularyProgress : "per user: status, weak flag, favourite, notes"
  Flashcard ||--o{ ReviewLog : "FSRS history"
  Vocabulary ||--o{ ExerciseAttempt : "practice history"
  Vocabulary ||--o{ Exercise : "stored AI exercises"
  LearningSession ||--o{ LearningSessionItem : "ordered steps"
  Achievement ||--o| UserAchievement : unlocked
  AIConversation ||--o{ AIMessage : ""
  ImportJob ||--o{ ImportJobItem : ""
  User {
    string id PK
    string email UK
    string passwordHash "null for Google-only"
    string role "USER|ADMIN"
    bool aiAccess
    datetime disabledAt
    datetime claimedAt "null = unclaimed legacy owner"
  }
  AuthSession {
    string id PK "SHA-256 of the cookie token"
    datetime expiresAt
    datetime lastSeenAt
  }
  Vocabulary {
    string id PK
    string ownerId FK "null = shared library"
    string ownerScope "shared or owner id"
    string normalizedKey
    enum contentStatus "DRAFT|INCOMPLETE|READY|ARCHIVED"
    int completenessScore
    json missingFields
    enum contentSource "SEED|MANUAL|AI|IMPORT"
    enum verification "UNREVIEWED|AI_REVIEWED|HUMAN_VERIFIED"
    json fieldProvenance
  }
  Flashcard {
    string id PK
    string userId FK
    enum kind "RECOGNITION|PRODUCTION"
    datetime due
    float stability
    float difficulty
    int state
    int version "optimistic lock"
  }
  ReviewLog {
    string userId FK
    string clientRequestId
    int rating
    json previousCard "undo snapshot"
    string dayKey
  }
```

Account tables: `User` (email, scrypt password hash or null, role, AI grant, disabled/claimed markers),
`AuthSession` (hashed session token, expiry, last seen, user agent), `OAuthAccount` (`google` + `sub`),
`SystemSetting` (global key → JSON: the shared AI provider settings and budgets under `ai`, the setup-code hash
under `auth.setupCodeHash`).

Per-user tables: `UserProfile` (one row per user), `Setting` (`(userId, key)` → validated JSON),
`UserCategoryPref` (a user's overrides of the roadmap categories: enabled, priority, target), `DailyProgress`
(per user and learning day), `XpEvent` (unique business key per user), `AIResponseCache`, `AIUsageLog`
(system-wide budgets sum over all users).

## Key constraints

| Constraint                                                                                | Purpose                                                                                                                             |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `User.email` unique (stored normalized: trimmed, lower-case)                              | One account per email.                                                                                                              |
| `OAuthAccount (provider, providerAccountId)` unique                                       | A Google identity belongs to one user.                                                                                              |
| `Vocabulary (ownerScope, normalizedKey)` unique                                           | Duplicate prevention per scope: once in the shared library, once per user's private entries.                                        |
| `Tag (ownerScope, name)` unique, `Collection (userId, name)` unique                       | Tags per scope, collections per user.                                                                                               |
| `VocabularySense (vocabularyId, order)` unique                                            | Stable sense ordering.                                                                                                              |
| `Flashcard (userId, senseId, kind)` unique                                                | Exactly one recognition and one production card per sense and learner.                                                              |
| `ReviewLog (userId, clientRequestId)`, `ExerciseAttempt (userId, clientRequestId)` unique | Idempotent submissions per user.                                                                                                    |
| `XpEvent (userId, key)` unique                                                            | XP is awarded at most once per action and user (no XP from retries/refreshes).                                                      |
| Primary keys starting with `userId` (`VocabularyProgress`, `DailyProgress`, `Setting`, …) | One row per user and entry / learning day / key.                                                                                    |
| `LearningSessionItem (sessionId, order)` unique                                           | Deterministic session order.                                                                                                        |
| `Pronunciation (vocabularyId, accent)` unique                                             | One UK and one US transcription.                                                                                                    |
| Cascading deletes                                                                         | Deleting vocabulary removes senses, cards, logs, attempts, progress; sessions remove items; deleting a user removes all their rows. |

A shared entry (or a sense of it) is never deleted while anyone has cards or reviews for it, or while anyone but the
deleting admin has personal data on it (progress fields, collection items, exercises, attempts): the service
answers 409 and the admin archives it instead (`assertSharedRemovable` in `src/server/vocabulary/access.ts`).

Database triggers (migration `integrity_checks`, re-created by `multi_user`, because SQLite cannot add CHECK
constraints later):

- `ReviewLog.rating` must be 1–4; `Flashcard.state` 0–3 with non-negative stability/reps/lapses.
- `Vocabulary.priority` 1–5 and `completenessScore` 0–100.
- **A vocabulary row can only be `READY` when `completenessScore = 100`** (defence in depth for the
  domain rule that only complete content enters learning).

## Indexes

Every `userId` column, sessions by user, due dates (`Flashcard.due`), card state, vocabulary status/category/CEFR/created date/favorite, review log
time/day/card/vocabulary, attempt day/type/vocabulary, session status/day, AI usage time. Library sorting by
progress fields uses `VocabularyProgress` (denormalized, recomputed after every learning event).

## Persistence

- Local: `data/vocabflow.db` (gitignored). Docker: named volume `vocabflow-data` mounted at `/app/data`,
  so data survives container restarts and recreation.
- Migrations are applied with `prisma migrate deploy` (also on container start); the seed is idempotent and
  never overwrites entries you edited (`fieldProvenance` with `manual: true`).
- Backups: `GET /api/backup` exports the signed-in user's own rows of every table listed in
  `src/server/backup/service.ts` (private entries, cards, history, settings, progress on shared words; never
  accounts, sessions, OAuth links, the AI cache or shared content). A whole-system backup is a copy of the
  database file taken while the app is stopped; `pnpm db:setup` / `pnpm db:migrate` make one before migrating.
