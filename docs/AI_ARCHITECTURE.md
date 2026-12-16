# AI architecture

AI is optional. Dashboard, library, flashcards, FSRS, objective quizzes, stored exercises, statistics, roadmap,
speech synthesis and backup never call AI. Opening a page never triggers an AI request.

## Who may use AI

AI runs on the owner's key, so it is a permission: **admins, and users an admin granted `aiAccess`** on the Admin
page (`canUseAi` in `src/server/auth/current-user.ts`). Everyone else gets 403 `AI_NOT_ALLOWED` ("Your account
has not been granted AI access.") and the interface hides or disables AI controls with that message. The check is
`requireAiAccess(actor)` at the top of the AI runtime, before the cache, the budget or the provider, so it covers
every AI feature (import, enrichment, evaluation, reading, quizzes, tutor) without each route having to remember
it. A permitted user can still turn AI off for themselves (`aiEnabled` in their Settings).

## Components (`src/server/ai/`)

| File          | Role                                                                                                                                                                                                                                                                                                                                                                    |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config.ts`   | Resolves availability: `OPENAI_API_KEY` (env only), model (`OPENAI_MODEL` or the admin's system settings), base URL, prices, budgets, token limit, timeout; with a user, also their AI access and own switch. No model name or price is hard-coded.                                                                                                                     |
| `provider.ts` | `AIProvider` interface (`generateStructured`, `chat`) and `AIError` codes.                                                                                                                                                                                                                                                                                              |
| `openai.ts`   | OpenAI-compatible Chat Completions over `fetch`: strict JSON-schema structured outputs (converted from Zod), retries with exponential backoff on 429/5xx/network/timeout, `max_completion_tokens` with `max_tokens` fallback for compatible servers.                                                                                                                    |
| `mock.ts`     | Deterministic fixtures (`AI_PROVIDER=mock`) for tests and offline QA. Output is labelled `[mock]`. Same failure contract as the real provider (off-schema output → `AI_INVALID_OUTPUT`).                                                                                                                                                                                |
| `runtime.ts`  | Orchestration: access gate (`requireAiAccess`) → availability → persistent cache → budget check → in-flight dedupe → provider → Zod validation → usage log → cache write.                                                                                                                                                                                               |
| `prompts.ts`  | Version-controlled prompt templates; the version is part of the cache key.                                                                                                                                                                                                                                                                                              |
| `schemas.ts`  | Strict output schemas (vocabulary entry, sentence/translation evaluation, extraction, reading, quiz, recommendations).                                                                                                                                                                                                                                                  |
| `services.ts` | VocabularyGenerator, VocabularyEnrichmentService (preview → apply; bulk mode fills only empty/failing sections), SentenceEvaluator, TranslationEvaluator, extraction, reading/quiz generation (stored as reusable `Exercise` rows; the same quiz input reuses its rows), recommendations.                                                                               |
| `tutor.ts`    | TutorService: conversations, learner context (selected words, recently learned words for conversation/IELTS/quiz/reading/workplace tasks, recent mistakes, weak words), 19 task templates incl. two structured tasks ("Generate a complete entry" → VocabularyGenerator, "Evaluate my sentence" → SentenceEvaluator, stored with a structured payload), "save example". |

## Caching and cost control

- `AIResponseCache` key = SHA-256 of task, prompt version, provider, model and normalized input, stored **per
  user** (one user's cached answer is never served to another). TTL per task (vocabulary generation: no expiry;
  evaluations 90 days; extraction 30 days). Hits are counted and logged.
- Identical concurrent requests share one in-flight promise (dedupe).
- `AIUsageLog` records the user, task, model, tokens, estimated cost, cache hit, success/error code and latency.
- Provider, model, base URL, token prices, budgets, token limit and timeout are **system settings**
  (`SystemSetting`, `src/server/settings/system.ts`), edited by admins under Admin → AI provider & budget.
- Budgets: daily and monthly USD limits (env `AI_DAILY_BUDGET_USD` / `AI_MONTHLY_BUDGET_USD` or the system
  settings) are **system-wide**: they cap the spend of all users together, counted in the app's default timezone.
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
