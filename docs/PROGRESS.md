# VocabFlow — Progress

_Last updated: 2026-12-16 (multi-user phase 1)_

## Current phase

**Multi-user accounts, phase 1 of 3: done** on branch `multi-user-auth` (design:
`docs/superpowers/specs/2026-12-16-multi-user-auth-design.md`, plan: `docs/superpowers/plans/2026-12-16-multi-user-auth.md`).
Phase 2 (ready for strangers) and phase 3 (AWS) are next; see "Next actions".

The single-user app before it was complete and **re-audited against the original specification** (every bullet
of §4–§27, checked in code). Those results are in `docs/VERIFICATION_REPORT.md` and the re-audit section below.

## Multi-user phase 1 (2026-12-16)

**Built**

- Self-written auth in `src/server/auth/**`: email + password (scrypt), Google OAuth 2.0 + OIDC over `fetch`
  (PKCE, verified emails only, safe linking rules), database sessions in the `vf_session` cookie (30 days,
  renewed under 15), same-origin check on every write, `/login`, `/register`, `/account` (name, password,
  Google link, open sessions), `/admin` (users: AI access, role, disable, temporary password; AI provider and
  budget).
- Every service takes the user first and filters by it; `route()` / `adminRoute()` / `publicRoute()` on every
  API route; every page requires a session (`requirePageUser`).
- Shared library (admin-edited, `ownerScope = "shared"`) and private entries; per-learner fields moved to
  `VocabularyProgress`; shared entries that anyone learned (cards, reviews) or that anyone but the deleting admin
  saved data on (favourite, notes, queue/hide, collections, exercises, practice attempts) cannot be deleted
  (409: archive instead).
- AI only for admins and users granted it (one gate in the AI runtime); system-wide AI settings and budgets;
  per-user AI cache and usage logs.
- Per-user backup/restore (older single-user backups still restore), per-user settings and timezone, stats,
  roadmap, gamification, imports and tutor.
- One migration (`20261216082212_multi_user`): legacy owner `legacy-owner` (ADMIN, unclaimed) owns all existing
  data, the library becomes shared, triggers are re-created. Claimed with a one-time setup code printed on the
  server console (`ADMIN_EMAIL` optional); `pnpm admin:promote <email>` as fallback. `pnpm db:migrate` backs the
  database up first.
- Docker compose passes `APP_URL`, `ADMIN_EMAIL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and stays bound to
  127.0.0.1; the entrypoint backs the database up when migrations are pending.

**Verified**

- `pnpm verify` green (typecheck, lint, unit, integration incl. the route-by-route isolation suite, build);
  `pnpm test:e2e` green: the 20 existing tests signed in as an admin claimed by global setup, plus `06-auth`
  (redirect to `/login?next=…`, register, sign out and back in, two users with separate progress, admin grants AI).
- Docker image builds (`docker compose -p vocabflow-auth build`).
- Upgrade dry run on a **copy** of `data/vocabflow.db`: migration applied, all 106 words shared, the existing
  sessions, XP and daily progress owned by `legacy-owner`, a wrong setup code rejected (422), the printed code
  claimed the account, and the dashboard showed 106 words, the 1-day streak and today's study time; a second user
  started from zero. The copy was deleted afterwards.
- **Not yet done:** upgrading the real `data/vocabflow.db` (waits for the owner's go-ahead; `pnpm db:setup`
  makes a backup first, see "Next actions"). Google sign-in was tested with a mocked code exchange (unit + integration), never against Google itself.

**Final branch review fixes (2026-12-16)**

- Shared-word delete guard also covers other users' personal data (progress fields, collection items,
  exercises, practice attempts); delete dialogs no longer promise a backup of shared words.
- System AI settings are seeded from the legacy owner's old keys at server start (`src/instrumentation.ts`).
- `/api/ai/status` returns base URL, budgets and system-wide spend to admins only.
- `POST /api/auth/logout` is public: it always clears the cookie, also for an expired session.
- `LEGACY_OWNER_ID` is defined once (`src/server/auth/constants.ts`). Docs updated (upgrade steps, setup-code
  caveat, architecture, requirements, database design).

**Open follow-ups (deferred from phase 1 reviews)**

- `AIUsageLog` rows are deleted with their user (cascade): deleting a user lowers the recorded system-wide spend.
  Keep the logs (set null or anonymise) before user deletion exists (phase 2).
- The "last admin" guard runs inside the process-wide write lock but outside a `$transaction`; make it
  transactional (or a DB constraint) before running more than one app instance (phase 3).
- An admin's delete of shared entries writes a safety backup of the admin's own data only, which does not include
  the shared content (the delete dialogs say so); a shared-library export or snapshot is needed for that case.
  Deleting is refused as soon as anyone else has cards, reviews or personal data on the word.
- Sessions are renewed only by API calls (pages cannot re-send the cookie); a user who only navigates pages for 15+
  days without any API call is not renewed and is signed out at expiry.
- Next.js answers `/admin` for non-admins with the not-found page but HTTP 200 (the app shell has already streamed
  behind `loading.tsx`); the content is hidden, only the status differs.

## Re-audit (2026-12-16): what was found and fixed

The earlier "all done" claim was partly wrong. The test suite was green, but these problems were untested:

**Data-integrity bugs**

- Import "merge existing" replaced a READY entry's meaning/grammar/examples with a flat CSV row. It now uses a
  fill-only merge (`fillMissing`) that never replaces or removes content.
- Bulk AI enrichment overwrote populated sections despite saying "empty sections only". It now fills only
  empty or failing sections and skips the AI call when there is nothing to fill.
- AI/import changes did not reset `HUMAN_VERIFIED`, and re-seeding overwrote the learner's verification.
  Both are fixed.
- Bulk CEFR/category/priority edits did not recompute content status. Fixed, and all entries are revalidated
  after each seed run.
- The collocation merge could pair an example with a translation of a different sentence. Guarded and tested.

**Logic bugs**

- The session summary under-counted XP because exercise XP was never counted.
- The interval shown on a rating button could differ from the one applied, because the FSRS fuzz was seeded
  by time.
- The P key played the answer on production cards before reveal.
- Cmd/Ctrl+Z inside the answer field undid the previous review instead of the text.
- A collocation card could fall back to showing the full answer sentence.
- Escape closed a dialog _and_ opened "Leave session".
- Multiple-choice mistakes were stored as an option index (shown as `"2"`); the option text is now stored.
- Weak flags never decayed for untouched words, and changing the rules did not reclassify words. Both now
  refresh.
- Achievements were unlocked while gamification was off.
- A budget set without token prices was silently not enforced. Paid requests are now blocked.
- `</untrusted_text>` inside imported text could break out of the prompt wrapper, and the term was outside it.

**Missing or partial features, now implemented**

- **Daily session:** step 5 now has daily-conversation and IELTS exercises, plus workplace sentence
  completion (3 new exercise types).
- **Learning screen:** favourite, "Practise more" and previous/next navigation.
- **AI tutor:**
  - structured "generate a complete entry" and "evaluate my sentence" tasks;
  - recently learned words as real context;
  - "Save example";
  - saving an explanation to a chosen word;
  - saved quizzes are listed and reused instead of being duplicated.
- **Speech and practice:**
  - spoken recall for typed-recall and collocation exercises, with recognition following the preferred accent;
  - adaptive difficulty in Practice;
  - reason-based remedial exercises for weak words;
  - a real reading-comprehension question;
  - AI reading answers saved to history.
- **Weak Words page:** trend, dated mistakes, and study content that works without AI (definition, memory tip,
  extra examples, common mistakes). It also shows confusions recorded from your own answers.
- **Library:**
  - bulk CEFR/category/priority editing;
  - collections can be renamed and deleted, and entries removed from them;
  - an overall-accuracy filter;
  - a "recently introduced" sort;
  - milestones and a history timeline on the detail page;
  - AI completion of CSV/JSON import drafts.
- **Roadmap:** subtopics, all topics shown, editable targets, custom learning paths.
- **Gamification and stats:** weekly goal, month calendar and personal records; the "All time" filter is no
  longer capped at 366 days; dashboard suggests weak-word practice alongside other work.
- **Reminders and preferences:** reminders use the learning timezone; preferred topics guide new-word
  selection and AI prompts.
- **Error handling:** loading and error states for session/review routes, plus a global error page.
- **Build and lint:**
  - the Turbopack whole-project tracing warning is fixed;
  - all lint warnings are cleared (now 0 errors, 0 warnings).

**Tests added**

- Unit tests:
  - AI provider validation with stubbed `fetch`;
  - FSRS fuzz, due dates and sibling independence;
  - adaptive selection, context exercises, reading comprehension and untrusted escaping;
  - fill-only merge, weekly goal, calendar, records and path progress.
- Integration tests:
  - session gaps and tutor structured tasks;
  - budgets (monthly and unpriced) and invalid AI output;
  - progress refresh, gamification switch and reading answers;
  - library content, roadmap paths and stats.
- E2E tests: replace-restore, "Practise more", the previous-words dialog, and Escape behaviour.

## Blockers

None. The real-database upgrade waits for the owner's explicit go-ahead.

## Known issues / limitations

See "Known limitations" in `docs/VERIFICATION_REPORT.md`. Live AI is still unverified; no key was provided
and no paid call was made.

## Phase 3 port notes

Things that are SQLite- or single-instance-specific and must change when moving to PostgreSQL / several instances:

- JSON path filter: `payload: { path: "$.quizKey", equals: … }` in `src/server/ai/services.ts` is the SQLite
  syntax; PostgreSQL uses an array path (`path: ["quizKey"]`).
- Admin user search (`src/server/auth/admin.ts`) relies on SQLite's case-insensitive `LIKE` for names; on
  PostgreSQL add `mode: "insensitive"` to the `contains` filters.
- The last-admin check (`updateUser`) runs under the process-wide write lock, outside a transaction: move it into
  a `$transaction` with a conditional update (or a DB constraint) before running more than one instance.
- `APP_URL` is required behind a TLS-terminating proxy (load balancer): without it the same-origin check sees the
  internal origin and every write is refused with 403.
- `AIUsageLog` cascades with its user: switch to `onDelete: SetNull` (or anonymise) before account deletion lands.
- `ImportJobItem.status` is a string on SQLite; if it becomes an enum on PostgreSQL, include `EXISTS_SHARED`.
- The write lock (`src/server/write-lock.ts`) is per process; PostgreSQL transactions/row locks must take over.

## Next actions

1. With the owner's go-ahead, upgrade `data/vocabflow.db`: stop the server; run `pnpm db:setup` (regenerates the
   Prisma client, backs the database up to `data/backups/pre-migrate-<time>.db`, migrates, seeds); start the
   server; claim the admin on `/register` with the printed setup code **using the email you intend to keep**
   (the code only works for an email without an account); then open Admin → AI provider & budget once to confirm
   the carried-over settings.
2. **Phase 2 — ready for strangers:** email verification, password reset by email, sign-in rate limiting and
   lockout, self-service account deletion (with the `AIUsageLog` follow-up above), privacy page.
3. **Phase 3 — AWS:** PostgreSQL (migrate SQLite data with a dedicated script), Amazon SES, HTTPS and a domain
   (`APP_URL=https://…`, Secure cookies, Google redirect URI), multi-instance safety (last-admin guard, write lock).
   Only after phases 2–3 may the app be exposed to the Internet.
4. Human linguistic verification of the seed: Library → entry → "I checked this entry". Then resolve the notes
   in `content/seed/REVIEW_NOTES.md`.
5. Optional: configure an AI key, model and token prices, then verify live AI with one small, authorised
   request.
6. Grow the dataset towards the 2,400-entry roadmap: import, or `scripts/ai-generate-batch.ts` in small,
   budgeted batches.
