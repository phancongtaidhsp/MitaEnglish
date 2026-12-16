# Learning engine

## Spaced repetition (FSRS)

- Library: **ts-fsrs 5.4.2** (FSRS-6 algorithm). v6.0 exists but requires Node ≥ 24 (see DECISIONS).
- Parameters: desired retention (default 0.90, Settings), maximum interval, fuzz, learning steps `1m, 10m`,
  relearning step `10m`, short-term scheduling enabled.
- **Cards**: every sense has two independent cards — `RECOGNITION` (English → meaning) and `PRODUCTION`
  (Vietnamese meaning + context → English). Recognition success never changes the production card.
- **Persisted state** (`Flashcard`): due, stability, difficulty, elapsed days, scheduled days, learning steps,
  reps, lapses, state (New/Learning/Review/Relearning), last review, leech flag, suspended flag, version.
- **Ratings**: Again / Hard / Good / Easy; predicted intervals for all four are shown before answering
  (`previewIntervals`).
- **Submission** (`submitReview`): write lock → idempotency check on `clientRequestId` → optional
  `expectedVersion` (stale submissions rejected) → `fsrs.next()` → conditional update on `version` →
  `ReviewLog` with full previous snapshot → daily counters → XP (`review:<logId>`) → progress recompute →
  achievements. All in one transaction.
- **Undo**: restores the exact previous snapshot, deletes the log and its XP, decrements counters and re-opens
  the session item that produced it.
- **Leeches**: `lapses ≥ leechThreshold` (default 8) flags the card; leeches count as weak.
- **Queue** (`getReviewQueue`): introduced, non-archived, non-suspended cards due before the end of the
  learning day; order = overdue → (re)learning → due today → pending first review. Daily review limit applies.
- **Sibling burying**: at most one card per vocabulary entry is shown per learning day (unless that card is
  already in progress today), so recognition and production prompts never reveal each other.
- **Forecast**: cards due per learning day for the next N days (overdue counted today).
- Timezone: learning days use the configured IANA timezone (default `Asia/Ho_Chi_Minh`); storage is UTC.

## Flashcard variants

Recognition: English → Vietnamese, listening recall, context recall. Production: Vietnamese → English (with a
cloze of a real example), definition → word, cloze deletion, collocation completion. First exposure uses the
most direct variant; later reviews rotate. Production prompts never contain the headword. The answer (and the
full entry) is revealed only after an attempt or an explicit reveal.

## Daily session

`startDailySession()` (resumable; one active daily session per day):

1. **Plan** — reviews due (≤ daily limit) and new words = target − already learned today, reduced when the
   estimated time (12 s/review, 2.5 min/new word) exceeds the available minutes or the backlog exceeds 150.
2. **New-word selection** — queued words first; then enabled roadmap categories by priority; B1–B2 before C1
   (C1/C2 share grows from 20% to 50% as you learn more); interleaved across categories.
3. **Steps** — Warm-up (recent mistakes, recently learned) → Review block → New words in groups of 5 →
   Immediate recall (recognition card + 2 objective exercises per word, interleaved) → Context practice
   (natural sentence, synonyms, reading, word family, error correction, matching, dictation) → Active
   production (production card per word + optional translation, own sentence, workplace, IELTS speaking) →
   Mistake review (generated when reached: a _different_ question type for every wrong answer or Again;
   up to two retries per word) → Summary.
4. **Recovery** — every item is persisted; refreshing or restarting the browser resumes at the first pending
   item. Pause/resume and active time (heartbeat every 15 s while visible) are stored.

Other session types: topic sessions, practice sessions (chosen exercise types and word source) and weak-word
sessions (revisit entry, then varied remedial exercises).

## Practice and grading

- 20 exercise types are generated **deterministically** from real content with a seeded RNG
  (`lib/practice/generators.ts`). Distractors prefer the same part of speech and similar CEFR level and
  exclude synonyms/related words of the target.
- The browser only receives the public payload; answer keys stay on the server.
- Objective grading (`lib/practice/grading.ts`): NFC normalisation, case and punctuation folding, curly quotes,
  hyphen handling, accepted alternatives (inflections, British -ise spellings), Damerau–Levenshtein typo
  tolerance (Off / Strict / Lenient), and "right word, wrong form" detection.
- Open tasks: AI evaluation when configured (structured, formative scores), otherwise model answers +
  self-assessment. Speech tasks compare the transcript word by word (not a pronunciation assessment).
- Practice attempts are stored separately (`ExerciseAttempt`) and **never** change FSRS scheduling.

## Learning status (documented rules)

Defaults are configurable in Settings → Spaced repetition → Learning-status rules.

| Status             | Rule                                                                                                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| NEW                | Not introduced.                                                                                                                                                                            |
| LEARNING           | Introduced; recognition not yet stable.                                                                                                                                                    |
| FAMILIAR (passive) | Every recognition card in Review with stability ≥ 7 days.                                                                                                                                  |
| ACTIVE             | Confident production (Good/Easy) on ≥ 2 distinct learning days, production cards in Review with stability ≥ 4 days, latest production review successful.                                   |
| MASTERED           | Recognition stability ≥ 60 days, production stability ≥ 30 days, confident production on ≥ 4 distinct days spanning ≥ 21 days, no lapse in the last 30 days, latest production successful. |

Exposure count alone never promotes a word; recognition alone can never make a word active.

## Weak words

Weak is a separate flag. Score (0–100) = weighted sum of: lapses, low recent review accuracy, production
failures, wrong practice answers, hint usage, spelling mistakes, slow median response, high FSRS difficulty,
low estimated retrievability, confusion with other words, leech status. A word is weak when the score ≥ 40
(configurable) with at least 3 data points, or when it is a leech. Reasons are stored and shown. Recovery
(weak → not weak) is recorded, rewarded with XP and the "Comeback" badge.

## Gamification

XP for new words, reviews, correct practice, completed sessions and daily goals; every award has a unique key
(no duplicates from retries, refreshes or repeated submissions; undo revokes review XP). Levels grow gently.
Streaks count learning days with meaningful activity; an unfinished today never breaks the streak. No lives,
no penalties. Gamification can be disabled.
