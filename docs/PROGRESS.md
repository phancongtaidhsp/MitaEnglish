# VocabFlow — Progress

_Last updated: 2026-12-24 (Grammar section with 30 lessons)_

## Current phase

**Multi-user accounts, phase 1 of 3: done and rolled out.** Merged into `main` and pushed (`fafac54`); the real
`data/vocabflow.db` was upgraded on 2026-12-18 (backup `data/backups/pre-migrate-20261218-080750.db`) and the
admin account has been claimed. Design: `docs/superpowers/specs/2026-12-16-multi-user-auth-design.md`, plan:
`docs/superpowers/plans/2026-12-16-multi-user-auth.md`.

**Phase 2a: done and rolled out** (`4b75620`, merged, pushed; real database upgraded 2026-12-18, backup
`data/backups/pre-migrate-20261218-143137.db`): sign-in throttling, immediate account deletion, privacy page.

**Phase 2b: done and rolled out** (`875831b`, `7e5a171`, pushed; real database upgraded 2026-12-18, backup
`data/backups/pre-migrate-20261218-161406.db`): email confirmation and password reset by email over SMTP. Email
stays off on the real server until SMTP settings are added.

**2026-12-20: live admin and email.** The owner's account is the administrator (promoted on the server). Email is
on: SMTP through SES with a send-only IAM user (`vocabflow-ses-smtp`), credentials in Parameter Store as
SecureString; a test message through SES's mailbox simulator was accepted (250). Local database upgraded with the same
migration (backup `data/backups/pre-migrate-vocabflow-20261220-075146.db`). SES production access was granted on 2026-12-20 (out of the sandbox: any recipient, 50,000/day, 14/s).
The privacy page names the operator and contact (2026-12-20). Not done by choice: Google sign-in. MFA on the `mita-english`
IAM user (administrator rights): the owner chose not to enable it for now (2026-12-20).

**2026-12-20: no more setup code** (decision #45): every sign-up is a learner; administrators are made on the
server with `pnpm admin:promote <email>` (live site: through Systems Manager). The setup-code field, its
generation and console print, the Google setup cookie, `POST /api/auth/google`, its rate limit and
`ADMIN_EMAIL` are gone; migration `20261220090000_remove_setup_code` (both databases) drops the stored hash.

**Phase 3: done (app side, merged and pushed `fde0846`) and deployed on 2026-12-19** as one EC2 server in
ap-southeast-1 (decision #44, `docs/DEPLOY_AWS.md` §0): t4g.small, SQLite, Caddy HTTPS, daily snapshots, no
SSH, started fresh (shared library only). **Live at https://vocab.keocaulong.com since 2026-12-20**: Cloudflare
DNS (A + 3 SES DKIM CNAMEs, DNS only) added, Let's Encrypt certificate (renewed by Caddy), SES identity verified.
Still open: SES SMTP credentials (needs the owner's go-ahead to create a sending-only IAM user), SES
production access, claiming the first admin, the privacy page's operator name and contact, MFA on the
`mita-english` IAM user.

**State on 2026-12-18:** typecheck, lint, 172 unit and 577 integration tests green on `main`; seed valid
(106 READY entries, all `AI_REVIEWED`, none `HUMAN_VERIFIED`). No `OPENAI_API_KEY`, Google OAuth client or
`APP_URL` configured yet, so live AI and real Google sign-in remain unverified.

**Seed expansion (2026-12-20):** the seed grew from 106 to **2,094 READY entries** (2,342 senses, 13,245 example
sentences; 493 IELTS Writing, 427 IELTS Speaking, 431 collocations/phrasal verbs/idioms, 270 software
engineering, 227 workplace, 246 daily conversation; CEFR mostly B2–C1), aimed at IELTS 6.5–7.5. Written in the
session following `content/seed/plan/BATCH_BRIEF.md` (no paid AI calls), checked by `pnpm db:validate`, all
`AI_REVIEWED`, none `HUMAN_VERIFIED`. The word plan is in `content/seed/plan/` (`wordlist.json` is the master;
near-duplicates of existing headwords were dropped, so it ends at ~2,000 rather than 2,400). New entries reach
the live site through the container's idempotent seed on each release.
Fixed the same day: once the library passed 999 entries every new session failed ("query parameter limit exceeded"), because the better-sqlite3 adapter reports no bind limit and Prisma fell back to 999 for its relation `IN (…)` queries; `src/server/db-factory.ts` now reports SQLite's real 32,766 (regression test in `tests/integration/session.test.ts`, "large libraries").
Release note: the server's 19 GB disk filled up with old images (each ~2.1 GB) and an image pull stalled the SSM
command; keep only the running and previous image (`docker rmi` older tags, they stay in ECR).

**Grammar (2026-12-24):** a separate Grammar section (`/grammar`): 30 lessons for IELTS 6.5–7.5 (B1–C1) explained in
Vietnamese, each with examples, common Vietnamese-learner mistakes, an IELTS tip and 10 exercises. 80% passes; passed
lessons come back after 3, 7, 21, 60 and 120 days, a failed one the next day (nav badge and a card on Today's Learning).
Lessons are files (`content/grammar/lessons`, guide `content/grammar/AUTHORING_GUIDE.md`, `pnpm grammar:validate`);
the `GrammarProgress` table holds scores and is part of backups and of the progress reset. Every exercise was solved
once more without the key and matched it; no person has reviewed the lessons yet.

The single-user app before it was complete and **re-audited against the original specification** (every bullet
of §4–§27, checked in code). Those results are in `docs/VERIFICATION_REPORT.md` and the re-audit section below.

## Phase 3 (2026-12-18)

**Built** (decisions #41–#43)

- PostgreSQL alongside SQLite, chosen by `DATABASE_URL` (`src/server/db-provider.ts`, `prisma.config.ts`):
  generated `prisma/postgres/schema.prisma` (`pnpm db:schema:pg`, unit test keeps it in step), migrations in
  `prisma/postgres/migrations` (baseline + CHECK constraints replacing the SQLite triggers), `@prisma/adapter-pg`
  pool (`DATABASE_POOL_SIZE`). Case-insensitive search (`containsText`), JSON key filters (`jsonKeyEquals`),
  key-order-insensitive JSON comparison (`sameJson`, revalidation was never idempotent on `jsonb`).
- Write lock across app instances: a PostgreSQL advisory lock on a dedicated connection inside the in-process
  queue; `closeWriteLockConnection()` at the end of the seed and write scripts (found when the container's
  seed never exited).
- Database TLS: one `DATABASE_URL` with `sslmode=verify-full&sslrootcert=…`; `migrationEngineUrl()` translates
  it for Prisma's migration engine, which ignores `verify-full` and would otherwise connect without TLS.
- Safety backups moved from `data/backups/<user>/` files into the `SafetyBackup` table (SQLite migration
  `20261218161927_phase3_safety_backups`; in the PostgreSQL baseline).
- `pnpm db:copy-to-pg`: one-transaction copy of a SQLite file into an empty, migrated PostgreSQL (dates, booleans,
  JSON converted; FK order from the catalog; refuses a non-empty target; sessions/attempts/links not copied).
- `pnpm test:integration:pg` (`INTEGRATION_DATABASE_URL`, wipes that database); `tests/integration/postgres.test.ts`
  proves the lock holds across connections.
- Container: `--build-arg DATABASE_PROVIDER=postgresql`; HSTS header (ignored by browsers over plain HTTP).
- Open items from 2a/2b fixed: restores no longer delete or import AI cost records (could hide spend from the
  system budget); `AuthAttempt` capped at 100,000 rows (oldest dropped); upgrade copies are named after their
  database (`pre-migrate-<db>-<time>.db`) and only the 10 newest per database are kept (older unnamed copies are
  left for the operator to delete).

- Fresh PostgreSQL installs get the unclaimed legacy-owner account (migration `20261218170200_legacy_owner`), so
  the first admin can be claimed with the setup code from the log; the copy tool replaces that placeholder.

**Review fixes (same day):** the write lock waits at most 2 minutes (`lock_timeout`, client query timeout,
TCP keepalive) and then answers 503 `BUSY`; a lost lock connection is logged and replaced, and late events of an
old connection can no longer orphan a newer one; migrations always verify the database certificate
(`sslaccept=strict`); `pnpm test:integration:pg` refuses to wipe a database whose name does not say
test/scratch/throwaway/tmp; card and tag order made identical on both databases; runbook copies data before the
first start and claims admin with one task; connection budget and PostgreSQL ≥15 ownership noted; privacy page
mentions the hosting provider's database backups.

**Verified:** SQLite: typecheck, lint, format, 202 unit and 628 integration tests. PostgreSQL 14 (local, scratch):
the whole integration suite (619 passed; the SQLite-only upgrade tests skipped) with the client generated for
PostgreSQL, typecheck against that client, the cross-instance lock tests; the dev server on a copy of the QA
database (every page 200, uppercase search, admin); `pnpm db:copy-to-pg` from the QA database (row counts equal,
dates/booleans/JSON spot-checked, a second run refused); TLS: right CA connects (app and migrations), wrong CA
refused (both). Container: `--build-arg DATABASE_PROVIDER=postgresql` image on an empty database → migrations,
seed (106 entries), server up, pages 200, HSTS header. Not verified: anything on AWS (nothing exists there).

**Open:** Prisma's pg adapter issues overlapping queries inside transactions (a pg deprecation warning, removed
in pg 9: keep pg on 8.x until Prisma changes it).

## Phase 2b (2026-12-18)

**Built** (design decisions #38–#40 in `docs/DECISIONS.md`; the owner chose SMTP and "unconfirmed blocks nothing")

- Email sending (`src/server/email/**`, nodemailer 10): `smtp` when `SMTP_HOST` is set (needs `EMAIL_FROM` and
  `APP_URL`; port 465 = TLS, other ports require STARTTLS), otherwise a local outbox folder in development
  (`data/outbox`, `pnpm dev:qa` uses `data/qa-outbox`) and **off** in production. `EMAIL_TRANSPORT` forces a mode;
  tests use `memory`. Emails are sent while the request waits (502 `EMAIL_FAILED` on failure, logged with the kind
  and a scrubbed error).
  The server prints at start-up when email goes to the outbox or is off because of incomplete settings.
- One-time links (`src/server/auth/email-links.ts`, table `EmailToken`, migration
  `20261218144949_phase2b_email_tokens`): 32-byte token in the URL fragment, only its SHA-256 stored, single use,
  tied to the address it was sent to, replaced by a newer link of the same purpose; confirmation 24 hours, reset
  1 hour. Links are built from `APP_URL`, never from the Host header (outbox/memory may fall back to the request).
- Confirmation: sent after an email + password sign-up; `POST /api/auth/verify-email` (**signed in**: a link only
  works for the account it was sent for; signed out, `/verify-email` asks to sign in and keeps the link for the
  tab) and `POST /api/auth/verify-email/resend`. At most 5 confirmation emails per address per hour, sign-ups
  included (a sign-up → delete → sign-up loop cannot flood an inbox). A banner on every app page, the Account page
  ("Email address: Not confirmed · Send confirmation link") and an "Email not confirmed" badge in Admin show the
  state; nothing is blocked. `emailVerified` is now on the session user and `/api/auth/me` (`emailEnabled` too).
- Password reset: `/forgot-password` → `POST /api/auth/forgot-password` (same answer for unknown addresses; 5 per
  email and 10 per IP per hour) → email → `/reset-password#token=…` (checks the link first) →
  `POST /api/auth/reset-password`: sets the password, confirms the address, signs out every session, deletes the
  user's reset links → `/login?reset=1`. Google-only accounts can use it to set a first password. Disabled and
  unclaimed accounts get nothing. Without email the sign-in page keeps the old hint (Google or ask an admin).
- Emails carry no text chosen at sign-up (no name), only fixed wording and the link.
- Privacy page: new "Emails" section, email-link records, confirmation state visible to admins.

**Review fixes (same day):** a confirmation link opened by the address's real owner (or a mail scanner) could
confirm an account someone else had registered with that address, and Google linking would then keep that
person's password — confirmation now needs the account's own session (test: "never confirms a squatted
address"); welcome emails are counted per address and carry no name; reset/confirm pages keep the link across a
reload; an admin's temporary password cancels emailed reset links; `EMAIL_TRANSPORT=memory` is refused in
production; `SMTP_SECURE` documented. The confirmation page now sends one request per link (module-level), after
a ref-based "run once" guard failed to send in development.

**Open (deferred):** outbox files hold working links and are never cleaned (development only). Fixed on
2026-12-20: emails are sent while the request waits (no loss on restart, no out-of-order links); the `effect`
ReDoS (Prisma's config loader) is overridden to 3.22.6 in `pnpm-workspace.yaml` until Prisma ships a fix.

**Verified:** typecheck, lint, format, 193 unit and 626 integration tests (new `email-links` suite, unit tests for
settings and messages, isolation manifest entries for the four new routes; the squatting test fails when the
account check is removed). Manual QA on `data/qa.db` (`pnpm dev:qa`): sign-up → banner → outbox email → confirm
link → banner gone, Account "Confirmed"; confirm link opened signed out → "Sign in to confirm" → sign in → one
request, confirmed; forgot password → outbox → reset page (survives a reload) → new password → `/login?reset=1`,
old session signed out, used link refused, sign in with the new password. Server log carried no address or token. Not verified: a real SMTP server (no account
configured), `pnpm build`/e2e in this checkout.

## Phase 2a (2026-12-18)

**Built** (design decisions #35–#37 in `docs/DECISIONS.md`)

- Sign-in throttling (`src/server/auth/throttle.ts`, table `AuthAttempt`): 5 failures per (email, IP) pair in
  15 minutes, with backstops of 50 per email and 20 per IP → 429 `TOO_MANY_ATTEMPTS` with `Retry-After` until the
  window passes; 10 sign-ups per IP per hour; 5 wrong setup codes per IP per 15 minutes (also via Google); a wrong
  current password on password change or account deletion counts as a failed sign-in. Check and count happen in
  one write-locked step (no parallel burst). Only SHA-256 hashes are stored, for 24 hours. Client IP: the entry
  `TRUST_PROXY_HOPS` from the right of `X-Forwarded-For` (default: the last one).
- Immediate account deletion: `DELETE /api/account` (password, or email for Google-only accounts) and
  `DELETE /api/admin/users/:id`; Account page "Delete account" (offers "Download my data first"), Admin users
  table "Delete" (type the email). The last active admin cannot delete themselves; admins delete themselves only
  from the Account page. Deleting cascades to all the user's data and private entries; `AIUsageLog.userId` is now
  `SetNull` (migration `20261218094146_phase2a_auth_attempts`) so system-wide spend is kept; private tags and the
  user's safety backups are removed. `/login?deleted=1` confirms the deletion.
- Account deletions are logged with ids only (`account.deleted`: user id, acting user id).
- Public `/privacy` page (linked from sign-in pages and the user menu) describing what the app stores, cookies,
  AI data flow, who can see data, export and deletion. **Operator name and contact are marked blanks** in
  `src/app/privacy/page.tsx`.

**Review fixes (same day):** client address behind a proxy (was off by one), atomic check-and-count, (email, IP)
pair limit instead of a 5-per-email lock that a stranger could abuse, privacy wording (hash type, retention,
session extension, tutor history, upgrade copies of the database are not touched by deletion).

**Open (deferred):** a "replace" restore can remove or add the user's own `AIUsageLog` rows (pre-existing, lets a
user with AI access skew system spend); `AuthAttempt` has no row cap within its 24 hours when addresses are
spoofed; full-database upgrade backups in `data/backups/` are never pruned and keep deleted users' data.

**Verified:** typecheck, lint, 184 unit and 596 integration tests (incl. new `auth-throttle`,
`account-deletion`, isolation manifest entries for the new routes). Not yet: `pnpm build`/e2e in this checkout
(the running server uses this folder's build) and the migration on the real database.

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
- Real database upgraded on 2026-12-18 with `pnpm db:setup` (backup first; 106 shared words, the owner's sessions,
  XP, daily progress and profile on `legacy-owner`, 7 triggers, `foreign_key_check` and `integrity_check` clean),
  then claimed as admin with the printed setup code.
- Google sign-in was tested with a mocked code exchange (unit + integration), never against Google itself.

**Final branch review fixes (2026-12-16)**

- Shared-word delete guard also covers other users' personal data (progress fields, collection items,
  exercises, practice attempts); delete dialogs no longer promise a backup of shared words.
- System AI settings are seeded from the legacy owner's old keys at server start (`src/instrumentation.ts`).
- `/api/ai/status` returns base URL, budgets and system-wide spend to admins only.
- `POST /api/auth/logout` is public: it always clears the cookie, also for an expired session.
- `LEGACY_OWNER_ID` is defined once (`src/server/auth/constants.ts`). Docs updated (upgrade steps, setup-code
  caveat, architecture, requirements, database design).

**Open follow-ups (deferred from phase 1 reviews)**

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

None in code. Phase 2b needs an email provider choice (Amazon SES or SMTP); real Google sign-in needs an OAuth
client; live AI needs a key and the owner's go-ahead for a paid call; phase 3 needs an AWS account and a domain.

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
- Behind a load balancer set `TRUST_PROXY_HOPS` (e.g. 1) so the per-IP sign-in limits see the real client.
- `ImportJobItem.status` is a string on SQLite; if it becomes an enum on PostgreSQL, include `EXISTS_SHARED`.
- The write lock (`src/server/write-lock.ts`) is per process; PostgreSQL transactions/row locks must take over.

## Next actions

1. Owner: open Admin → AI provider & budget once to confirm the settings carried over from the single-user app
   (the database upgrade and admin claim are done).
2. **Phase 2 — ready for strangers.** 2a is built on branch `phase-2a` (merge, then `pnpm db:setup` with the
   server stopped, `pnpm build`, restart; fill in the privacy page blanks). 2b: email verification and password
   reset by email (needs an email provider).
3. **Phase 3 — AWS:** PostgreSQL (migrate SQLite data with a dedicated script), Amazon SES, HTTPS and a domain
   (`APP_URL=https://…`, Secure cookies, Google redirect URI), multi-instance safety (last-admin guard, write lock).
   Only after phases 2–3 may the app be exposed to the Internet.
4. Human linguistic verification of the seed: Library → entry → "I checked this entry". Then resolve the notes
   in `content/seed/REVIEW_NOTES.md`.
5. Optional: configure an AI key, model and token prices, then verify live AI with one small, authorised
   request.
6. The dataset is at 2,094 entries (plan done). Further growth, if wanted: new lists in `content/seed/plan/`
   written to `BATCH_BRIEF.md`, import, or `scripts/ai-generate-batch.ts` in small, budgeted batches.
