# VocabFlow

An English vocabulary learning app for Vietnamese-speaking software engineers aiming for C1 and
IELTS 6.5–7.5. It combines FSRS spaced repetition, active recall, contextual practice and an optional AI
tutor, running on SQLite (or PostgreSQL for a hosted install). Each person has their own account (email + password or Google) and their own
progress; the seeded library is shared, and only administrators can edit it or grant AI access.

> **Running it for other people:** the app side of all three phases is done (accounts, sign-in limits,
> email confirmation and reset, account deletion, PostgreSQL, HTTPS-aware cookies and headers). Expose it only
> the way `docs/DEPLOY_AWS.md` describes — behind HTTPS, with PostgreSQL, SMTP email and the privacy page's
> operator name and contact filled in. A plain `pnpm start` or Docker run stays bound to `127.0.0.1` and has
> no HTTPS of its own.

![Dashboard](docs/screenshots/dashboard-desktop-light.png)

## Highlights

- **106 complete seed entries** across six roadmap areas — UK/US IPA, Vietnamese meanings, learner-friendly
  definitions, synonyms with usage differences, collocations, workplace + IELTS examples with translations,
  common mistakes, word families, memory tips. Validated automatically (`pnpm db:validate`).
- **Real FSRS scheduling** (ts-fsrs) with independent recognition and production cards, interval previews,
  undo, leech detection, sibling burying and review forecasting.
- **Guided daily session** (~30 min): warm-up → reviews → new words in groups → immediate recall →
  context practice → active production → mistake review → summary. Pause, resume, survive refreshes.
- **Practice Center** with 23 exercise types (multiple choice, cloze, collocations, dictation, error
  correction, matching, reading comprehension, synonyms, word family, workplace/conversation/IELTS sentence
  completion, translation, sentence writing, workplace simulation, IELTS Speaking/Writing, read-aloud and
  spoken recall), with adaptive difficulty per word.
- **Weak-word detection** with transparent, configurable reasons, reason-based remedial practice and study
  material that works without AI; passive vs active vocabulary.
- **AI (optional)**: complete entries, smart import from text, tutor, sentence/translation evaluation,
  reading passages, quizzes — cached, budgeted and never required. Only administrators and the people they
  grant access to can use it.
- **Accounts**: sign-up with email + password or Google, sessions you can review and sign out on the Account
  page, an Admin page for users (AI access, roles, disabling, temporary passwords) and the AI provider.
- Dashboard, statistics (month calendar, personal records), roadmap with custom learning paths, placement check,
  gamification (weekly goal, badges), backup/restore, light/dark/system theme, keyboard shortcuts, responsive
  desktop/tablet/mobile layout.

## Quick start (local, macOS)

Requirements: Node.js ≥ 20.9 (tested with 22), pnpm 10.

```bash
pnpm install
pnpm db:setup
pnpm dev
```

Open http://127.0.0.1:3000. Stop with `Ctrl+C`. The database lives in `data/vocabflow.db`.
Then create the administrator account (next section).

Production mode: `pnpm build && pnpm start` (also bound to 127.0.0.1:3000).

## First run: claim the administrator account

Every database starts with a pre-created administrator, the "legacy owner", that owns the existing learning
data (on an upgraded database: all your words, cards and history). Nobody can sign in to it until it is
claimed:

1. Start the server. While the account is unclaimed, the console prints a one-time **setup code**:

   ```text
   ============================================================
     VocabFlow setup code (admin claim): ABCD-EFGH
   ```

   The code is single-use and changes on every server start; only its hash is stored. With Docker, read it
   with `docker compose logs vocabflow`.

2. Open `/register?setup=1` (the setup code field is only shown there), enter your name, email and password, and the code in **Setup code (administrators only)**.
   (With Google configured, you can instead enter the code and press "Continue with Google".)
3. You are signed in as the administrator and own the existing data. The setup field disappears.

Anyone who signs up without the code gets a normal account with an empty learning history.

The setup code only works for an email that has **no account yet**: signing up with an email that already
exists is refused (409 "An account with this email already exists") before the code is checked, and a Google
sign-in with an existing account signs in to that account and ignores the code. So claim the administrator
first, with the email you intend to keep, before you or anyone else signs up. If your email already has an
account, claim with another email, or make the existing account an administrator with
`pnpm admin:promote <email>` (that does not move the legacy owner's learning data to it).

- `ADMIN_EMAIL` (optional, in `.env`): when set, only that email can use the setup code.
- Lost the code? Restart the server for a new one. Need another admin, or locked yourself out?
  From a shell on the server: `pnpm admin:promote <email>` makes an existing account an administrator and
  re-enables it (it refuses the unclaimed legacy owner: claim that one with the setup code).
- Forgotten passwords: there is no email in phase 1. Users sign in with Google or ask an administrator, who
  sets a temporary password on the Admin page.

## Upgrading from the single-user version

1. Stop the server.
2. Run `pnpm db:setup`: it regenerates the Prisma client, copies the database to
   `data/backups/pre-migrate-<time>.db`, applies the migrations (all existing data goes to the legacy owner)
   and runs the idempotent seed.
3. Start the server and note the setup code it prints.
4. Claim the administrator on `/register?setup=1` with that code, using the email you intend to keep (see above).
5. Open **Admin → AI provider & budget** once and check the settings carried over from your old AI settings.

## Google sign-in (optional)

The Google button is hidden until both variables are set.

1. In Google Cloud Console → **APIs & Services → Credentials**, create an **OAuth client ID** of type
   **Web application** (configure the OAuth consent screen first if asked; scopes: `openid`, `email`,
   `profile`).
2. Add the authorized redirect URI `${APP_URL}/api/auth/google/callback`, for example
   `http://localhost:3000/api/auth/google/callback`. Google only accepts `http://localhost` or an `https://`
   domain, so locally set `APP_URL=http://localhost:3000` and open the app at that address (not
   `127.0.0.1`).
3. Put the values in `.env` and restart:

   ```bash
   APP_URL=http://localhost:3000
   GOOGLE_CLIENT_ID=...
   GOOGLE_CLIENT_SECRET=...
   ```

Google accounts are accepted only with a verified email. A Google sign-in with the email of an existing
account links Google to that account. If that account's email had never been verified, its password is
removed and its sessions are signed out, so whoever registered someone else's email first loses access.

`APP_URL` is also the origin that writes must come from (CSRF check), and when it starts with `https://` the
session cookie is marked `Secure`. Leave it empty locally without Google: the request's own origin is used.

## Accounts: sign-in limits, email, deletion and privacy

- **Sign-in limits.** 5 failed sign-ins for one email from one network address within 15 minutes block that
  email from that address ("Too many attempts. Try again in N minutes.") until the window passes; the owner can
  still sign in from their own address. Looser backstops: 50 failures per email from any addresses, and 20
  failures per address across emails. Sign-ups are limited to 10 per address per hour and wrong setup codes to 5
  per 15 minutes. Blocks lift on their own; someone flooding an email from many addresses can keep password
  sign-in for it blocked while the flood lasts (Google sign-in is not affected).
- **Client address.** Behind a reverse proxy or load balancer, set `TRUST_PROXY_HOPS` (e.g. `1`) so the address the
  proxy saw is used. Without a trusted proxy the address comes from a header the client can set, so the per-address
  limits can be dodged or aimed at another address; the per-email backstop still applies.
- **Deleting an account** (Account → Delete account) is immediate and permanent. It needs the password, or the
  email for a Google-only account. Administrators can also delete other users in Admin. The last active
  administrator cannot delete themselves.
- **Email** (confirmation links, password reset). Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`,
  `EMAIL_FROM` and `APP_URL` to send through any SMTP service (Amazon SES, Gmail, Mailgun, ...). Without
  `SMTP_HOST`, `pnpm dev` writes each email as a text file to `data/outbox/` (QA: `data/qa-outbox/`) and
  `pnpm start` turns email off: "Forgot your password?" then says to use Google or ask an administrator. An
  unconfirmed address blocks nothing; a banner reminds the user. Reset links work for 1 hour, confirmation links
  for 24 hours (and only while signed in to that account), each once.
- **Privacy page** at `/privacy`. Before letting other people use the app, fill in the operator name and contact
  email at the top of `src/app/privacy/page.tsx` (they are marked "to be filled in").

## Docker

```bash
docker compose up -d --build
```

Open http://127.0.0.1:3000. Stop with `docker compose down` (data is kept in the `vocabflow-data`
volume; `docker compose down -v` would delete it). Migrations and the idempotent seed run on start; when
migrations are pending, the database is first copied to `data/backups/` in the volume. Read the setup code
with `docker compose logs vocabflow`. `APP_URL`, `ADMIN_EMAIL`, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`
are passed through from your `.env`. The port stays bound to `127.0.0.1`.

## AI configuration (optional)

Copy `.env.example` to `.env` and set:

```bash
OPENAI_API_KEY=...        # server-side only; never sent to the browser, logged or backed up
OPENAI_MODEL=...          # the model id you want to use
OPENAI_BASE_URL=          # optional, any OpenAI-compatible endpoint
AI_DAILY_BUDGET_USD=1
AI_MONTHLY_BUDGET_USD=10
```

Restart the server. As an administrator, open **Admin → AI provider & budget** and enter your provider's
token prices so costs can be estimated and budgets enforced. The key, model and budgets are shared by
everyone; budgets cover all users' spend together.

AI runs on your key, so it is off for new accounts: administrators always have it, and you grant it to
others with the **AI access** switch on the Admin page. Each person can still turn AI off for themselves in
**Settings → AI features**. Without a key, every core feature still works and AI buttons explain why they
are unavailable. AI responses are cached in the database per user; opening a page never triggers an AI call.

## Backups

- **Settings → Backup & data → Download full backup** (or `GET /api/backup`) — one JSON file with **your own**
  data: your private words, cards, FSRS state, history, sessions, settings, achievements, notes and
  collections, plus your progress on shared library words (not the shared entries themselves). Emails,
  passwords, sessions, Google links and API keys are never included.
- Restore from the same screen: the file is validated and previewed; choose **Merge** or **Replace**.
  Replace only touches your own data. A safety backup of your current data is written to
  `data/backups/<your user id>/` first. Older single-user backups can still be restored into the signed-in
  account.
- There is no whole-system backup in the interface. To move or back up everything (all users and the shared
  library), copy `data/vocabflow.db` while the app is stopped. `pnpm db:setup` and `pnpm db:migrate` copy it
  to `data/backups/pre-migrate-<time>.db` before applying migrations.

## Development

```bash
pnpm typecheck && pnpm lint
pnpm test                # unit
pnpm test:integration    # integration (isolated DB, mocked AI)
pnpm test:e2e            # Playwright (production build, isolated DBs)
pnpm db:validate         # seed content validation
```

Manual testing should use the QA database: `pnpm db:setup:qa && pnpm dev:qa` (port 3001, mocked AI). Claim
its admin with the setup code printed by `pnpm dev:qa`.

Documentation: [`docs/`](docs) — architecture, database design (ER diagram), learning engine, vocabulary
schema, AI architecture, design system, testing, decisions, progress and the verification report.
