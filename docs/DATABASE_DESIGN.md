# Database design

SQLite via Prisma 7 (`prisma/schema.prisma`, migrations in `prisma/migrations/`). All timestamps are UTC.
The canonical vocabulary document (nested JSON) is stored **normalized**; `src/server/vocabulary/mapper.ts`
converts in both directions.

## Entity relationships

```mermaid
erDiagram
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
  Vocabulary ||--o| VocabularyProgress : "learning status, weak flag"
  Flashcard ||--o{ ReviewLog : "FSRS history"
  Vocabulary ||--o{ ExerciseAttempt : "practice history"
  Vocabulary ||--o{ Exercise : "stored AI exercises"
  LearningSession ||--o{ LearningSessionItem : "ordered steps"
  Achievement ||--o| UserAchievement : unlocked
  AIConversation ||--o{ AIMessage : ""
  ImportJob ||--o{ ImportJobItem : ""
  Vocabulary {
    string id PK
    string normalizedKey UK
    enum contentStatus "DRAFT|INCOMPLETE|READY|ARCHIVED"
    int completenessScore
    json missingFields
    enum contentSource "SEED|MANUAL|AI|IMPORT"
    enum verification "UNREVIEWED|AI_REVIEWED|HUMAN_VERIFIED"
    json fieldProvenance
  }
  Flashcard {
    string id PK
    enum kind "RECOGNITION|PRODUCTION"
    datetime due
    float stability
    float difficulty
    int state
    int version "optimistic lock"
  }
  ReviewLog {
    string clientRequestId UK
    int rating
    json previousCard "undo snapshot"
    string dayKey
  }
```

Stand-alone tables: `UserProfile` (single row), `Setting` (key → validated JSON), `DailyProgress` (per learning
day), `XpEvent` (unique business key), `AIResponseCache`, `AIUsageLog`.

## Key constraints

| Constraint                                                            | Purpose                                                                           |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `Vocabulary.normalizedKey` unique                                     | Duplicate prevention (case/whitespace/quote-insensitive headword).                |
| `VocabularySense (vocabularyId, order)` unique                        | Stable sense ordering.                                                            |
| `Flashcard (senseId, kind)` unique                                    | Exactly one recognition and one production card per sense.                        |
| `ReviewLog.clientRequestId`, `ExerciseAttempt.clientRequestId` unique | Idempotent submissions.                                                           |
| `XpEvent.key` unique                                                  | XP is awarded at most once per action (no XP from retries/refreshes).             |
| `LearningSessionItem (sessionId, order)` unique                       | Deterministic session order.                                                      |
| `Pronunciation (vocabularyId, accent)` unique                         | One UK and one US transcription.                                                  |
| Cascading deletes                                                     | Deleting vocabulary removes senses, cards, logs, attempts; sessions remove items. |

Database triggers (migration `integrity_checks`, because SQLite cannot add CHECK constraints later):

- `ReviewLog.rating` must be 1–4; `Flashcard.state` 0–3 with non-negative stability/reps/lapses.
- `Vocabulary.priority` 1–5 and `completenessScore` 0–100.
- **A vocabulary row can only be `READY` when `completenessScore = 100`** (defence in depth for the
  domain rule that only complete content enters learning).

## Indexes

Due dates (`Flashcard.due`), card state, vocabulary status/category/CEFR/created date/favorite, review log
time/day/card/vocabulary, attempt day/type/vocabulary, session status/day, AI usage time. Library sorting by
progress fields uses `VocabularyProgress` (denormalized, recomputed after every learning event).

## Persistence

- Local: `data/vocabflow.db` (gitignored). Docker: named volume `vocabflow-data` mounted at `/app/data`,
  so data survives container restarts and recreation.
- Migrations are applied with `prisma migrate deploy` (also on container start); the seed is idempotent and
  never overwrites entries you edited (`fieldProvenance` with `manual: true`).
- Backups: `GET /api/backup` exports every table listed in `src/server/backup/service.ts` (except the AI cache).
