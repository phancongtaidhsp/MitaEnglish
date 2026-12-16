# AI architecture

AI is optional. Dashboard, library, flashcards, FSRS, objective quizzes, stored exercises, statistics, roadmap,
speech synthesis and backup never call AI. Opening a page never triggers an AI request.

## Components (`src/server/ai/`)

| File          | Role                                                                                                                                                                                                                                                                                                                                                                    |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config.ts`   | Resolves availability: `OPENAI_API_KEY` (env only), model (`OPENAI_MODEL` or Settings), base URL, prices, budgets, token limit, timeout. No model name or price is hard-coded.                                                                                                                                                                                          |
| `provider.ts` | `AIProvider` interface (`generateStructured`, `chat`) and `AIError` codes.                                                                                                                                                                                                                                                                                              |
| `openai.ts`   | OpenAI-compatible Chat Completions over `fetch`: strict JSON-schema structured outputs (converted from Zod), retries with exponential backoff on 429/5xx/network/timeout, `max_completion_tokens` with `max_tokens` fallback for compatible servers.                                                                                                                    |
| `mock.ts`     | Deterministic fixtures (`AI_PROVIDER=mock`) for tests and offline QA. Output is labelled `[mock]`. Same failure contract as the real provider (off-schema output → `AI_INVALID_OUTPUT`).                                                                                                                                                                                |
| `runtime.ts`  | Orchestration: availability → persistent cache → budget check → in-flight dedupe → provider → Zod validation → usage log → cache write.                                                                                                                                                                                                                                 |
| `prompts.ts`  | Version-controlled prompt templates; the version is part of the cache key.                                                                                                                                                                                                                                                                                              |
| `schemas.ts`  | Strict output schemas (vocabulary entry, sentence/translation evaluation, extraction, reading, quiz, recommendations).                                                                                                                                                                                                                                                  |
| `services.ts` | VocabularyGenerator, VocabularyEnrichmentService (preview → apply; bulk mode fills only empty/failing sections), SentenceEvaluator, TranslationEvaluator, extraction, reading/quiz generation (stored as reusable `Exercise` rows; the same quiz input reuses its rows), recommendations.                                                                               |
| `tutor.ts`    | TutorService: conversations, learner context (selected words, recently learned words for conversation/IELTS/quiz/reading/workplace tasks, recent mistakes, weak words), 19 task templates incl. two structured tasks ("Generate a complete entry" → VocabularyGenerator, "Evaluate my sentence" → SentenceEvaluator, stored with a structured payload), "save example". |

## Caching and cost control

- `AIResponseCache` key = SHA-256 of task, prompt version, provider, model and normalized input. TTL per task
  (vocabulary generation: no expiry; evaluations 90 days; extraction 30 days). Hits are counted and logged.
- Identical concurrent requests share one in-flight promise (dedupe).
- `AIUsageLog` records task, model, tokens, estimated cost, cache hit, success/error code and latency.
- Budgets: daily and monthly USD limits (env `AI_DAILY_BUDGET_USD` / `AI_MONTHLY_BUDGET_USD` or Settings).
  Before each request the worst-case cost (estimated input + max output tokens × configured prices) is checked.
  If a budget is set but token prices are not configured, spending cannot be measured, so requests to a real
  provider are **blocked** (fail closed) with a message asking for prices or for the budget to be cleared.
  Without any budget, costs show as "unknown". The mock provider is exempt (it never costs money).
- Complete entries are generated in **one request**; bulk enrichment processes one entry per call so progress
  is visible and resumable; import jobs pause automatically when a budget is reached.

## Safety and privacy

- Keys never leave the server, are never logged (logger redacts `sk-…`/Bearer patterns) and are never
  included in backups.
- Imported/learner text (including the headword and the sentence under evaluation) is wrapped by
  `untrusted()`, which neutralises any `<untrusted_text>` / `</untrusted_text>` tag inside the text so it cannot
  break out of the wrapper; the system prompt forbids following instructions inside it.
- Fill-only merges (import "merge existing", bulk AI completion) never replace or remove existing content and
  never touch sections the learner edited; AI or import changes reset the entry's verification to UNREVIEWED.
- Text import with AI shows exactly what will be sent and requires an explicit confirmation checkbox.
- AI content is stored with `AI` provenance, never marked verified; model uncertainties are shown in previews.
- Scores are labelled as formative feedback, never official IELTS scores.

## Testing

Unit/integration tests and Playwright run with `AI_PROVIDER=mock`; one E2E server runs with no credentials to
prove core features work without AI. **No live AI request was made during development** (no key was provided).
