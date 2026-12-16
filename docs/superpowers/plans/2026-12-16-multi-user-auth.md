# Multi-user accounts and authentication (phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn VocabFlow into a multi-user app with self-written email/password and Google sign-in, an admin role, AI access granted per user, and every piece of learner data owned by exactly one user.

**Architecture:** A small self-contained auth module (`src/server/auth/**`) issues database-backed sessions in an httpOnly cookie. `route()` resolves the user for every API call and enforces same-origin writes. Every service that touches learner data takes the user explicitly as its first argument and filters by it. Vocabulary is either shared (admin-curated, `ownerScope = "shared"`) or private (`ownerScope = <userId>`). Per-learner fields move to `VocabularyProgress`. Existing data is migrated to a pre-created "legacy owner" admin account, which the operator claims with a one-time setup code printed on the server console.

**Tech Stack:** Next.js 16.5 (App Router, `src/proxy.ts`, `src/instrumentation.ts`), Prisma 7.10 + SQLite (better-sqlite3 adapter), Zod, `node:crypto` (scrypt, randomBytes, SHA-256), hand-written Google OAuth 2.0 + OIDC over `fetch` (no new dependency; Arctic was dropped because npm marks it unsupported), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-16-multi-user-auth-design.md` (Vietnamese). Read it before starting any task; section numbers below refer to it.

## Global Constraints

- Work on branch `multi-user-auth` created from `main`. Never run migrations or tests against `data/vocabflow.db`. Use the integration DB (`tests/.data`), the QA DB (`data/qa.db`) or a copy.
- Follow CLAUDE.md conventions:
  - route handlers use `route()`, `publicRoute()` or `adminRoute()` from `src/server/http.ts`;
  - bodies go through `readJson()` with Zod;
  - every write runs in `withWriteLock()`, and multi-table writes also run in `prisma.$transaction`;
  - logs never contain learner content, emails, passwords, tokens or cookies.
- Code must run on PostgreSQL later:
  - no new SQLite-only SQL, apart from re-creating the existing triggers;
  - no unique constraint that relies on a nullable column.
- Cookie and session rules:
  - session cookie `vf_session`: `HttpOnly`, `SameSite=Lax`, `Path=/`, plus `Secure` when `APP_URL` starts with `https://`;
  - a session lasts 30 days and is renewed when fewer than 15 days remain;
  - `lastSeenAt` is written at most once every 5 minutes per session;
  - the DB stores only the SHA-256 hex of the token, which is 32 random bytes encoded as base64url.
- Password storage and limits:
  - password hash: scrypt N=32768, r=8, p=1, 16-byte salt, 64-byte key, stored as `scrypt$32768$8$1$<saltB64>$<hashB64>`;
  - passwords are 10–128 characters;
  - `userAgent` is truncated to 200 characters.
- Google sign-in:
  - OAuth state, PKCE verifier and `next` are kept in cookies that last 10 minutes (`vf_oauth_state`, `vf_oauth_verifier`, `vf_oauth_next`);
  - scopes are `openid email profile`;
  - the ID token is accepted only when `email_verified === true`.
- Environment variables: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `APP_URL`, `ADMIN_EMAIL`. Add all four to `.env.example` empty, with comments. There is no signing secret.
- Legacy owner: id `legacy-owner`, email `owner@vocabflow.invalid`, role `ADMIN`, `claimedAt = null`. Sign-up rejects any email ending in `.invalid`.
- Error codes:
  - `UNAUTHORIZED` → 401;
  - `FORBIDDEN` → 403;
  - `AI_NOT_ALLOWED` → 403, with message "Your account has not been granted AI access.";
  - a resource belonging to another user is reported as `NOT_FOUND` → 404.
- No email is ever sent in phase 1. The forgot-password hint reads: "Sign in with Google or ask an administrator to reset your password."
- The app still binds to `127.0.0.1`. The README warns that phase 1 must not be exposed to the Internet.
- UI copy is in English, like the rest of the app. Every new page has loading, empty and error states.

## Review Focus

1. **User B sends user A's ids** (session, private word, conversation, import job, collection, card, path) → B gets 404 and A's rows are unchanged. Pinned by the route-isolation test in Task 13.
2. **Both users send the same `clientRequestId` string, or review the same shared word** → they get separate cards and separate logs, with no 409 and no cross-talk. Pinned in Task 7.
3. **A user is disabled, or their password is changed, while a tab is open** → the next API call returns 401 and the next page load redirects to `/login`. Pinned in Task 3.
4. **A `next=` value of `//evil.com`, `https://evil.com`, `/\evil.com` or `javascript:`** → redirect goes to `/`. Pinned in Task 4 (`safeNextPath`).
5. **The same email typed differently**, for example `" A@Example.COM "` and `"a@example.com"`, refers to one account. A second registration fails with 409, and login works with either form. Pinned in Task 4.

---

## File structure

```
src/server/auth/
  types.ts           Role, AuthUser, Actor
  password.ts        hashPassword, verifyPassword, DUMMY_PASSWORD_HASH
  session.ts         SESSION_COOKIE, createSession, validateSessionToken, invalidate*, sessionCookieOptions
  origin.ts          isSameOriginWrite
  current-user.ts    getUserFromRequest, getCurrentUser, requirePageUser, requirePageAdmin, canUseAi
  redirect.ts        safeNextPath
  accounts.ts        normalizeEmail, registerWithPassword, loginWithPassword, signInWithGoogle, changePassword
  setup-code.ts      LEGACY_OWNER_ID/EMAIL, ensureSetupCode, verifySetupCode, isLegacyOwnerUnclaimed
  google.ts          googleConfigured, createGoogleAuthorization, exchangeGoogleCode (fetch, PKCE S256)
  admin.ts           listUsers, updateUser, adminResetPassword
  defaults.ts        ensureUserDefaults (profile + settings rows for a new user)
src/server/vocabulary/access.ts   visibleVocabularyWhere, canEditContent, assertContentEditable, assertSharedRemovable
src/server/settings/system.ts     getSystemSettings, updateSystemSettings
src/proxy.ts, src/instrumentation.ts
src/app/(auth)/layout.tsx, login/page.tsx, register/page.tsx
src/app/(app)/account/page.tsx, admin/page.tsx
src/app/api/auth/{register,login,logout,me,password}/route.ts
src/app/api/auth/google/route.ts, google/callback/route.ts, sessions/route.ts, sessions/[id]/route.ts
src/app/api/admin/users/route.ts, users/[id]/route.ts, users/[id]/password/route.ts, settings/route.ts
src/components/auth/{login-form,register-form,google-button}.tsx
src/components/account/account-view.tsx, src/components/admin/{users-table,system-settings-form}.tsx
scripts/backup-db.ts, scripts/admin-promote.ts
prisma/migrations/<ts>_multi_user/migration.sql
tests/unit/auth-*.test.ts, tests/integration/{auth,isolation,shared-library,ai-access,migration}.test.ts
tests/integration/isolation.manifest.ts, e2e/06-auth.spec.ts
```

## Conversion window (Tasks 5–11)

Task 2 changes primary keys and unique constraints, so `pnpm typecheck` stays red until Task 11 finishes. During Tasks 5–11 each task must:

- make its own named test files pass with `pnpm vitest run --project <unit|integration> <files>`;
- leave `pnpm typecheck` errors only in files that a later task lists.

Task 12 is the first task that must pass all of `pnpm verify`.

### Conversion rule for every service

Each exported function that reads or writes learner data takes the user as its first parameter:

- `userId: string` when it only scopes data;
- `actor: Actor` when it also needs the role or AI permission.

The function filters every query by that user. Lookups by id use `findFirst({ where: { id, userId } })`, or the composite unique. They never fetch by id and compare afterwards. A missing row throws `notFound(...)`.

Callers (route handlers, pages, other services) pass the user along. No global, AsyncLocalStorage or implicit "current user" is allowed below the route or page layer.

---

### Task 1: Auth primitives (password, session token, origin, next-path)

**Files:**

- Create: `src/server/auth/types.ts`, `password.ts`, `origin.ts`, `redirect.ts`
- Modify: `.env.example`
- Test: `tests/unit/auth-primitives.test.ts`

**Interfaces:**

- Produces:
  - `type Role = "USER" | "ADMIN"`;
  - `interface AuthUser { id: string; email: string; name: string | null; image: string | null; role: Role; aiAccess: boolean; hasPassword: boolean; sessionId: string }`;
  - `type Actor = Pick<AuthUser, "id" | "role" | "aiAccess">`;
  - `hashPassword(password: string): Promise<string>`;
  - `verifyPassword(password: string, stored: string | null): Promise<boolean>`. A `null` value is checked against `DUMMY_PASSWORD_HASH`, so timing stays constant, and returns false;
  - `isSameOriginWrite(method: string, headers: Headers, requestUrl: URL, appUrl?: string): boolean`;
  - `safeNextPath(next: string | null | undefined): string`.

- [ ] **Step 1: Write the failing tests**

```ts
it("hashes in the documented format and verifies", async () => {
  const h = await hashPassword("correct horse 1");
  expect(h).toMatch(/^scrypt\$32768\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
  expect(await verifyPassword("correct horse 1", h)).toBe(true);
  expect(await verifyPassword("wrong horse 1", h)).toBe(false);
  expect(await verifyPassword("anything", null)).toBe(false);
});
it("same password hashes differently (salted)", async () => {
  expect(await hashPassword("abcdefghij")).not.toBe(await hashPassword("abcdefghij"));
});
it.each([
  ["GET", null, true],
  ["POST", "http://127.0.0.1:3000", true],
  ["POST", null, false],
  ["POST", "https://evil.com", false],
  ["DELETE", "http://127.0.0.1:3000.evil.com", false],
])("origin %s %s → %s", (method, origin, ok) => {
  const h = new Headers(origin ? { origin } : {});
  expect(isSameOriginWrite(method, h, new URL("http://127.0.0.1:3000/api/x"), undefined)).toBe(ok);
});
it("uses APP_URL when given", () => {
  const h = new Headers({ origin: "https://vocab.example.com" });
  expect(isSameOriginWrite("POST", h, new URL("http://10.0.0.5:3000/api/x"), "https://vocab.example.com")).toBe(true);
});
it.each([
  ["/learn", "/learn"],
  ["/library?q=a", "/library?q=a"],
  ["//evil.com", "/"],
  ["https://evil.com", "/"],
  ["/\\evil.com", "/"],
  ["javascript:alert(1)", "/"],
  [null, "/"],
  ["/login", "/"],
  ["/register", "/"],
])("safeNextPath(%s) = %s", (input, out) => expect(safeNextPath(input)).toBe(out));
```

- [ ] **Step 2: Run them and confirm they fail.** Run `pnpm vitest run --project unit tests/unit/auth-primitives.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement the four modules.** `verifyPassword` uses `crypto.timingSafeEqual`. `isSameOriginWrite` returns true for GET, HEAD and OPTIONS. Otherwise it requires an exact `Origin` match: the origin of `appUrl` if set, else `requestUrl.origin`. `safeNextPath` accepts only values that start with a single `/`, are not followed by `/` or `\`, and are not `/login` or `/register`.
- [ ] **Step 4: Add the env vars.** Add the four env vars to `.env.example` with comments.
- [ ] **Step 5: Run the tests again.** Expected: PASS.
- [ ] **Step 6: Commit.**

```bash
git add src/server/auth tests/unit/auth-primitives.test.ts package.json pnpm-lock.yaml .env.example
git commit -m "Add auth primitives: scrypt passwords, same-origin check, safe next path"
```

### Task 2: Schema and data migration

**Files:**

- Modify: `prisma/schema.prisma`, `package.json` (`db:migrate`, `db:setup`, `db:setup:qa` run `tsx scripts/backup-db.ts` first)
- Create: `prisma/migrations/<timestamp>_multi_user/migration.sql`, `scripts/backup-db.ts`
- Test: `tests/integration/migration.test.ts`

**Interfaces:**

- Produces the schema for every later task:
  - **New tables:** `User`, `OAuthAccount`, `AuthSession`, `SystemSetting`, `UserCategoryPref(userId, categoryKey, enabled Boolean?, priority Int?, target Int?, @@id([userId, categoryKey]))`. All fields follow spec §7.2.
  - **Per-table changes:** follow spec §7.3 exactly. Composite keys get Prisma's default names (`userId_vocabularyId`, `userId_key`, `userId_dayKey`, `userId_achievementKey`, `userId_senseId_kind`, `userId_clientRequestId`, `ownerScope_normalizedKey`, `ownerScope_name`, `userId_name`).
  - **Vocabulary:** `Vocabulary.ownerId String?` plus `ownerScope String @default("shared")`.
  - **VocabularyProgress** gains `queuedAt`, `introducedAt`, `knownAt`, `isFavorite Boolean @default(false)`, `personalNotes`, `sourceContext` and `hiddenAt`. The same fields are removed from `Vocabulary`.
  - **Relations:** every relation to `User` uses `onDelete: Cascade`.
- Produces `scripts/backup-db.ts`. It copies the SQLite file named by `DATABASE_URL` to `data/backups/pre-migrate-<YYYYMMDD-HHmmss>.db` when that file exists, and does nothing otherwise.

- [ ] **Step 1: Write the failing migration test.** The test applies migrations up to `20261216024947_integrity_checks` to a fresh file DB, inserts a small single-user fixture with raw SQL, applies the new migration, then checks:

```ts
it("assigns all existing learner rows to legacy-owner and keeps vocabulary shared", async () => {
  expect(await db.user.findUnique({ where: { id: "legacy-owner" } })).toMatchObject({
    email: "owner@vocabflow.invalid",
    role: "ADMIN",
    claimedAt: null,
    passwordHash: null,
  });
  for (const t of [
    "flashcard",
    "reviewLog",
    "learningSession",
    "xpEvent",
    "dailyProgress",
    "vocabularyProgress",
    "setting",
    "collection",
    "aIConversation",
    "importJob",
    "exerciseAttempt",
    "userAchievement",
    "userProfile",
  ])
    expect(await (db as any)[t].count({ where: { NOT: { userId: "legacy-owner" } } })).toBe(0);
  expect(await db.vocabulary.count({ where: { ownerScope: "shared", ownerId: null } })).toBe(await db.vocabulary.count());
});
it("moves per-learner vocabulary fields into VocabularyProgress", async () => {
  const p = await db.vocabularyProgress.findUnique({
    where: { userId_vocabularyId: { userId: "legacy-owner", vocabularyId: fx.favoriteWordId } },
  });
  expect(p).toMatchObject({ isFavorite: true, personalNotes: "my note", sourceContext: "seen in standup", introducedAt: expect.any(Date) });
});
it("re-creates every integrity trigger", async () => {
  await expect(
    db.$executeRawUnsafe(`UPDATE "Vocabulary" SET "contentStatus"='READY', "completeness"=50 WHERE id='${fx.draftId}'`),
  ).rejects.toThrow();
  await expect(db.$executeRawUnsafe(`INSERT INTO "ReviewLog" (... rating ...) VALUES (... 7 ...)`)).rejects.toThrow();
  const names = await db.$queryRawUnsafe<{ name: string }[]>(`SELECT name FROM sqlite_master WHERE type='trigger'`);
  expect(names.map((n) => n.name).sort()).toEqual([
    "Flashcard_state_insert_check",
    "Flashcard_state_update_check",
    "ReviewLog_rating_check",
    "Vocabulary_priority_check",
    "Vocabulary_priority_update_check",
    "Vocabulary_ready_insert_check",
    "Vocabulary_ready_update_check",
  ]);
});
it("creates legacy-owner on an empty database too", async () => {
  /* fresh DB, apply all, expect the user row */
});
```

- [ ] **Step 2: Run it and confirm it fails.** Run `pnpm vitest run --project integration tests/integration/migration.test.ts`. Expected: FAIL.
- [ ] **Step 3: Edit the schema and generate the migration.** Edit `schema.prisma`, then run `pnpm prisma migrate dev --create-only --name multi_user` against a scratch DB (`DATABASE_URL=file:./data/scratch.db`).
- [ ] **Step 4: Hand-edit `migration.sql`** so it does the following:
  - insert the legacy-owner `User` row before any redefined table is copied;
  - fill `userId` with `'legacy-owner'` in every `INSERT INTO new_X SELECT …`;
  - set `ownerScope = 'shared'` for existing `Vocabulary` and `Tag` rows;
  - insert `VocabularyProgress` rows for vocabularies that have favourite, notes, context or introduction data but no progress row, and copy the seven fields;
  - re-create all seven triggers verbatim from `20261216024947_integrity_checks/migration.sql`;
  - keep `PRAGMA foreign_keys` handling exactly as Prisma generated it.
- [ ] **Step 5: Write `scripts/backup-db.ts`** and wire it into the three package scripts.
- [ ] **Step 6: Run the migration test.** Expected: PASS. Then `pnpm db:generate`.
- [ ] **Step 7: Dry-run on a copy of the real DB.**

```bash
cp data/vocabflow.db /private/tmp/vf-copy.db && DATABASE_URL=file:/private/tmp/vf-copy.db pnpm prisma migrate deploy
```

Then run `sqlite3 /private/tmp/vf-copy.db 'select count(*) from Vocabulary; select count(*) from User;'`. Expected: 106 and 1.

- [ ] **Step 8: Commit.**

```bash
git add prisma scripts/backup-db.ts package.json tests/integration/migration.test.ts
git commit -m "Add multi-user schema and migrate existing data to a legacy owner"
```

### Task 3: Sessions, current user, and route guards

**Files:**

- Create: `src/server/auth/session.ts`, `src/server/auth/current-user.ts`
- Modify: `src/server/errors.ts`, `src/server/http.ts`, `src/server/ai/provider.ts` (add `AI_NOT_ALLOWED` to the `AIError` code union), `src/server/logger.ts` call sites in `http.ts` (log `userId` only)
- Test: `tests/integration/auth-session.test.ts`, `tests/integration/helpers.ts`

**Interfaces:**

- Consumes: Task 1 types, Task 2 schema.
- Produces:
  - `SESSION_COOKIE = "vf_session"`, `SESSION_DAYS = 30`;
  - `createSession(userId: string, userAgent: string | null): Promise<{ token: string; expiresAt: Date }>`;
  - `validateSessionToken(token: string): Promise<AuthUser | null>`. It returns null when the session is expired, deleted, belongs to a disabled user, or belongs to the unclaimed legacy owner. It renews and updates `lastSeenAt` following the throttle rule;
  - `invalidateSession(sessionId: string): Promise<void>`;
  - `invalidateUserSessions(userId: string, exceptSessionId?: string): Promise<void>`;
  - `sessionCookieOptions(expiresAt: Date): { name; value-less options }`;
  - `getUserFromRequest(req: NextRequest): Promise<AuthUser | null>`;
  - `getCurrentUser(): Promise<AuthUser | null>`, which uses `cookies()` from `next/headers`;
  - `requirePageUser(): Promise<AuthUser>`, which redirects to `/login?next=<current path>` and reads the current path from the `x-vf-path` header set by the proxy;
  - `requirePageAdmin(): Promise<AuthUser>`, which calls `notFound()` for non-admins;
  - `canUseAi(u: Actor): boolean`;
  - `unauthorized()`, `forbidden(code = "FORBIDDEN", message)` in `errors.ts`.
- Produces in `http.ts`:
  - `route(fn: (req, params, user: AuthUser) => Promise<unknown>)` requires a user;
  - `adminRoute(fn)` requires `role === "ADMIN"`;
  - `publicRoute(fn: (req, params, user: AuthUser | null) => …)` works without one;
  - all three reject a mutating request that fails `isSameOriginWrite` with 403 `FORBIDDEN`;
  - `AI_STATUS.AI_NOT_ALLOWED = 403`.
- Produces in the test helpers:
  - `createTestUser(opts?: { email?: string; role?: Role; aiAccess?: boolean; password?: string }): Promise<AuthUser & { token: string }>`;
  - `authedRequest(user: { token: string }, method: string, path: string, body?: unknown): NextRequest`, which sets the cookie and `Origin: http://127.0.0.1:3000`;
  - `resetDatabase()` also clears the auth tables and re-creates the claimed `legacy-owner`, which tests use as the admin fixture.

- [ ] **Step 1: Write the failing tests.**

```ts
it("validates a fresh session and rejects a tampered token", async () => { … expect(await validateSessionToken(token + "x")).toBeNull(); });
it("stores only the SHA-256 of the token", async () => { expect(await prisma.authSession.findFirst({ where: { id: token } })).toBeNull(); });
it("expires after 30 days and renews when < 15 days remain", async () => { vi.setSystemTime(...) … });
it("route() returns 401 without a cookie and 403 for cross-origin POST", async () => { … });
it("adminRoute() returns 403 for a USER", async () => { … });
it("disabled user's open session is rejected on the next request", async () => {
  const u = await createTestUser(); await prisma.user.update({ where: { id: u.id }, data: { disabledAt: new Date() } });
  expect(await validateSessionToken(u.token)).toBeNull();
});
it("changing password invalidates other sessions but not the current one", async () => { … });
```

- [ ] **Step 2: Run them and confirm they fail.** Expected: FAIL.
- [ ] **Step 3: Implement `session.ts`, `current-user.ts`, the `errors.ts` helpers and the three route wrappers.** Existing handlers keep compiling because the third argument is optional to them.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** with message "Add database sessions, current-user helpers and guarded route wrappers".

### Task 4: Accounts, setup code, and Google sign-in

**Files:**

- Create: `src/server/auth/accounts.ts`, `setup-code.ts`, `google.ts`, `defaults.ts`, `src/instrumentation.ts`, `scripts/admin-promote.ts` (script `admin:promote`)
- Create routes:
  - `api/auth/register`: POST, public;
  - `api/auth/login`: POST, public;
  - `api/auth/logout`: POST, user;
  - `api/auth/me`: GET, public, returns `{ user: AuthUser | null, googleEnabled: boolean, setupPending: boolean }`; PATCH, user, body `{ name: string (1–80) }` to rename;
  - `api/auth/password`: PUT, user;
  - `api/auth/google` and `api/auth/google/callback`: GET, public;
  - `api/auth/sessions`: GET, user;
  - `api/auth/sessions/[id]`: DELETE, user.
- Test: `tests/unit/auth-accounts.test.ts`, `tests/integration/auth.test.ts`

**Interfaces:**

- Consumes: Tasks 1 and 3.
- Produces:
  - `normalizeEmail(raw: string): string`: trims and lowercases;
  - `registerWithPassword(input: { email: string; password: string; name?: string; setupCode?: string }): Promise<{ userId: string; claimedLegacy: boolean }>`. It throws 409 `CONFLICT` for a duplicate email and 422 for `.invalid` emails or a bad password length;
  - `loginWithPassword(email: string, password: string): Promise<string | null>`: returns the userId, and null when disabled or wrong;
  - `interface GoogleIdentity { sub: string; email: string; emailVerified: boolean; name: string | null; picture: string | null }`;
  - `signInWithGoogle(id: GoogleIdentity, setupCode?: string): Promise<{ userId: string; created: boolean; linked: boolean; claimedLegacy: boolean }>`, which follows the three linking rules of spec §7.5 in order;
  - `changePassword(userId: string, current: string | null, next: string, keepSessionId: string): Promise<void>`. `current` is required when the user has a password;
  - `ensureUserDefaults(userId: string, tx?): Promise<void>`;
  - `LEGACY_OWNER_ID`, `LEGACY_OWNER_EMAIL`;
  - `isLegacyOwnerUnclaimed(): Promise<boolean>`;
  - `ensureSetupCode(): Promise<string | null>`. It generates 8 random base32 characters in the form `XXXX-XXXX`, stores the SHA-256 in `SystemSetting` key `auth.setupCodeHash`, and returns the plaintext only to its caller;
  - `verifySetupCode(code: string, email: string): Promise<boolean>`, which enforces `ADMIN_EMAIL` when it is set;
  - `googleConfigured(): boolean`;
  - `createGoogleAuthorization(): { url: URL; state: string; codeVerifier: string }`;
  - `exchangeGoogleCode(code: string, codeVerifier: string): Promise<GoogleIdentity>`, hand-written: POST `https://oauth2.googleapis.com/token` (form body: `code`, `client_id`, `client_secret`, `redirect_uri`, `grant_type=authorization_code`, `code_verifier`), then decode the returned `id_token` payload (base64url JSON) and require `iss` ∈ {`https://accounts.google.com`, `accounts.google.com`}, `aud === GOOGLE_CLIENT_ID`, `exp` in the future. No signature check is needed because the token comes straight from Google's token endpoint over TLS (Google's documented guidance);
  - `createGoogleAuthorization()` builds `https://accounts.google.com/o/oauth2/v2/auth` with `response_type=code`, `client_id`, `redirect_uri`, `scope=openid email profile`, `state`, `code_challenge` (S256 of the verifier) and `code_challenge_method=S256`; state and verifier are 32 random bytes base64url.
- `src/instrumentation.ts` `register()` calls `ensureSetupCode()` when `NEXT_RUNTIME === "nodejs"`. When it returns a code, it prints a framed console message: "VocabFlow setup code (admin claim): XXXX-XXXX". The message goes through `console.log`, not the logger.
- A successful claim deletes `auth.setupCodeHash`. Running `pnpm admin:promote <email>` sets `role = ADMIN`, `claimedAt = now`, `disabledAt = null`, and prints the result.

- [ ] **Step 1: Write the failing tests.**

```ts
// unit
it("normalizes emails", () => expect(normalizeEmail("  A@Example.COM ")).toBe("a@example.com"));
// integration
it("register + login works with case-variant email; duplicate → 409", async () => { … });
it("rejects .invalid emails and passwords shorter than 10 or longer than 128", async () => { … });
it("first sign-up without setup code becomes a normal USER; legacy owner stays unclaimed", async () => { … });
it("sign-up with the right setup code claims legacy-owner (ADMIN, keeps data), code is single-use", async () => { … });
it("wrong code → normal USER; ADMIN_EMAIL set and different email → code rejected", async () => { … });
it("Google: existing OAuthAccount signs in the same user", async () => { … });
it("Google: same email links, sets emailVerified, and wipes an unverified passwordHash + sessions", async () => { … });
it("Google: same email with already-verified password account keeps the password", async () => { … });
it("Google: emailVerified=false is refused with 403", async () => { … });
it("Google: new identity creates user with profile + settings defaults", async () => { … });
it("callback rejects a state mismatch and a missing verifier cookie", async () => { /* vi.mock google.ts exchangeGoogleCode */ });
it("unclaimed legacy owner cannot log in by any route", async () => { … });
it("logout deletes the session and clears the cookie", async () => { … });
it("DELETE /api/auth/sessions/:id of another user's session → 404", async () => { … });
```

- [ ] **Step 2: Run them and confirm they fail.** Expected: FAIL.
- [ ] **Step 3: Implement the modules and routes.**
  - Routes set the cookie with `sessionCookieOptions` through `NextResponse.cookies.set`.
  - The Google route stores the state, the verifier and `safeNextPath(next)` cookies.
  - The callback validates the state, calls `signInWithGoogle`, creates a session, and redirects to the `next` path.
  - On error the callback redirects to `/login?error=google`.
  - Without Google config both Google routes return 404.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** with message "Add registration, login, Google sign-in and admin setup code".

### Task 5: Settings, profile, and system settings

**Files:**

- Modify: `src/lib/settings-schema.ts`, `src/server/settings/service.ts`, `src/server/preferences.ts`, `src/server/ai/config.ts`, `src/app/api/settings/route.ts`, `src/app/api/profile/route.ts`
- Create: `src/server/settings/system.ts`
- Test: `tests/integration/settings-system.test.ts`

**Interfaces:**

- Produces:
  - `userSettingsSchema`: today's `appSettingsSchema` minus `aiProvider`, `aiModel`, `aiBaseUrl`, `aiInputPricePerMTok`, `aiOutputPricePerMTok`, `aiDailyBudgetUsd`, `aiMonthlyBudgetUsd`, `aiMaxOutputTokens` and `aiTimeoutSeconds`. It keeps `aiEnabled`;
  - `systemSettingsSchema`: exactly those nine fields with their current defaults;
  - `type UserSettings`, `type SystemSettings`;
  - `getSettings(userId: string): Promise<UserSettings>`, `updateSettings(userId: string, patch): Promise<UserSettings>`. They are stored in `Setting(userId, key "app")`;
  - `getProfile(userId)`, `updateProfile(userId, patch)`, `ensureProfile(userId)`;
  - `getSystemSettings(): Promise<SystemSettings>`. On the first call, when the `SystemSetting` row `ai` is missing, it seeds the row from the legacy owner's old AI keys in `Setting(legacy-owner, "app")` if present;
  - `updateSystemSettings(patch): Promise<SystemSettings>`;
  - `getAiConfig(actor?: Actor): Promise<AiConfig>`. It merges the system settings with the env key. When `actor` is given, `enabled` also requires `canUseAi(actor)` and that user's `aiEnabled`;
  - `getClientPreferences(actor: Actor)`. Its `aiEnabled` is the effective value.
- `/api/settings` PUT strips system keys, `learningPaths` and `activePathId`, as it does today. Changing the classification rules or the retention value refreshes only that user's progress, via `refreshAllProgress(userId)`. Pass `userId` now; Task 7 makes the function use it.

- [ ] **Step 1: Write the failing tests.** Cover: two users have independent settings, timezone and profile; a USER's PUT cannot set `aiDailyBudgetUsd`; legacy AI keys seed `SystemSetting` once; `getAiConfig(actor)` is disabled for a USER without `aiAccess` and enabled for an ADMIN with the mock provider.
- [ ] **Step 2: Run them and confirm they fail.**
- [ ] **Step 3: Implement the changes and convert all callers.** Find the callers with `rg -n "getSettings\(|getProfile\(|getClientPreferences\(|getAiConfig\(" src`.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** with message "Split per-user settings from system AI settings".

### Task 6: Vocabulary library ownership and shared-library rules

**Files:**

- Create: `src/server/vocabulary/access.ts`
- Modify: `src/server/vocabulary/{repository,queries,collections,mapper}.ts`, `src/server/seed/run-seed.ts`, routes under `api/vocabulary/**`, `api/collections/**` and `api/export`, plus library pages and components that show favourite, notes or archive actions
- Test: `tests/integration/shared-library.test.ts`, plus updates to `vocabulary.test.ts` and `library-content.test.ts`

**Interfaces:**

- Produces:
  - `visibleVocabularyWhere(actor: Actor): Prisma.VocabularyWhereInput`. For a USER this is `OR [{ ownerScope: "shared", contentStatus: "READY", archivedAt: null }, { ownerId: actor.id }]`. For an ADMIN it is `OR [{ ownerScope: "shared" }, { ownerId: actor.id }]`;
  - `ownerScopeFor(actor: Actor, target: "shared" | "private"): string`;
  - `canEditContent(actor: Actor, v: { ownerId: string | null }): boolean`;
  - `assertContentEditable(actor, vocabularyId): Promise<void>`, which throws 404 when the entry is not visible and 403 `FORBIDDEN` when it is not editable;
  - `assertSharedRemovable(vocabularyId: string, senseIds?: string[]): Promise<void>`, which throws 409 `CONFLICT` with message "People are learning this word; archive it instead." when any `Flashcard` or `ReviewLog` exists for it or for those senses;
  - `saveVocabulary(actor, doc, opts)`. Admin writes default to shared and user writes to private. It calls `assertSharedRemovable` before deleting senses of a shared entry;
  - `getVocabularyView(actor, id)`, `listVocabulary(actor, query)`, `libraryFacets(actor)`;
  - `setFavorite(userId, vocabularyId, value)`, `setPersonalNotes(userId, …)`, `setQueued(userId, …)`, `setHidden(userId, vocabularyId, hidden: boolean)`. These upsert `VocabularyProgress` and need only visibility, not edit rights;
  - `archiveVocabulary(actor, id)`, `restoreVocabulary(actor, id)`, `deleteVocabulary(actor, id)`, `bulkUpdateVocabulary(actor, …)`, `setVerification(actor, …)`;
  - collection functions take `userId`.
- `findVocabularyByHeadword(actor, headword)` looks in the actor's private scope first, then in the shared scope if the shared entry is visible to the actor.
- Tags: a USER can attach only shared tags or tags in their own scope. A new tag goes into `ownerScopeFor(actor, private)`. Topics are read-only for USER.
- Library search also matches the caller's own `personalNotes`, through a relation filter on that user's `VocabularyProgress`.
- The seed writes `ownerScope "shared"` and `ownerId null`.

- [ ] **Step 1: Write the failing tests.**

```ts
it("USER sees shared READY + own entries, not shared DRAFT/ARCHIVED, not another user's private", …);
it("USER cannot edit/delete/archive/verify a shared entry (403) but can favorite, note, queue and hide it", …);
it("A's favorite and note on a shared word are invisible to B", …);
it("admin cannot delete a shared word or remove a sense once someone has a card; can archive", …);
it("archived shared word: not introduced to new learners, existing cards still due for reviewers", …);
it("two users may each own a private entry with the same headword", …);
it("a USER-created tag is not listed for another user", …);
```

- [ ] **Step 2: Run them and confirm they fail.**
- [ ] **Step 3: Implement the changes and convert all callers**, including `api/export`, which exports only visible entries plus the caller's personal fields.
- [ ] **Step 4: Run** `shared-library`, `vocabulary` and `library-content` tests. Expected: PASS.
- [ ] **Step 5: Commit** with message "Scope vocabulary to shared and private owners".

### Task 7: Reviews, cards, progress, XP, and daily refresh

**Files:**

- Modify: `src/server/srs/{review-service,review-view}.ts`, `src/server/progress/{service,refresh}.ts`, `src/server/vocabulary/repository.ts` (`ensureCardsForVocabulary`), routes `api/review/**`
- Test: `review.test.ts` (update), `tests/integration/multi-user-review.test.ts`

**Interfaces:**

- Produces:
  - `ensureCardsForVocabulary(tx, userId, vocabularyId, now?)`;
  - `introduceVocabulary(userId, vocabularyId)`, `markAsKnown(userId, …)`;
  - `submitReview(userId, input)`, `undoLastReview(userId, …)`, `setCardSuspended(userId, cardId, …)`;
  - `getReviewQueue(userId, …)`, `getNextDueCard(userId, …)`, `getIntervalPreview(userId, cardId)`, `getReviewForecast(userId, …)`, `getReviewCard(userId, cardId)`;
  - `recomputeVocabularyProgress(tx, userId, vocabularyId)`, `bumpDailyProgress(tx, userId, …)`;
  - `awardXp(tx, userId, key, …)`, `revokeXp(tx, userId, key)`, `unlockAchievement(tx, userId, key)`;
  - `activeDayKeys(userId)`, `checkAchievements(userId, …)`;
  - `refreshAllProgress(userId)`, `refreshProgressIfStale(userId)`. The stale marker is `Setting(userId, "progress.refreshedDay")`, and the day is computed in that user's timezone.
- The review queue excludes vocabulary the user has hidden. For an archived shared word, the queue keeps the user's existing cards and introduces no new ones.

- [ ] **Step 1: Write the failing tests.** Cover:
  - two users review the same shared sense with the same `clientRequestId` string, and both succeed with separate cards and logs;
  - undo by B of A's review returns 404;
  - XP and streak are per user;
  - `refreshProgressIfStale(A)` does not touch B's rows;
  - a hidden word drops out of the queue.
- [ ] **Step 2: Run them and confirm they fail.**
- [ ] **Step 3: Implement the changes and convert all callers.**
- [ ] **Step 4: Run** `review` and `multi-user-review`. Expected: PASS.
- [ ] **Step 5: Commit** with message "Scope FSRS cards, reviews, progress and XP per user".

### Task 8: Learning sessions and practice

**Files:**

- Modify: `src/server/session/service.ts`, `src/server/practice/{attempts,content}.ts`, routes `api/sessions/**` and `api/plan`, plus `src/app/(focus)/session/[id]/page.tsx`, `(focus)/review/session/page.tsx` and `(app)/learn/page.tsx`
- Test: update `session.test.ts` and `learning-gaps.test.ts`, and `tests/integration/helpers.ts` (`answerCurrent(userId, sessionId, wrong?)`)

**Interfaces:**

- Produces:
  - `planDailySession(userId)`, `pickNewWords(actor, …)`, `getResumableSession(userId)`;
  - `startDailySession(actor, …)`, `startTopicSession(actor, …)`, `startPracticeSession(actor, …)`, `startWeakSession(actor, …)`;
  - `getSessionState(userId, sessionId)`, `performItemAction(userId, sessionId, itemId, action)`, `sessionControl(userId, sessionId, …)`, `buildSessionSummary(userId, sessionId)`;
  - `recordAttempt(userId, …)`, `recordReadingAnswer(userId, …)`;
  - `loadTargets(actor, …)`, `loadDistractorPool(actor, …)`. Distractors may come from any shared READY entry and the actor's own entries;
  - `answerCurrent(userId, sessionId, wrong = false)`.
- `pickNewWords` draws only from `visibleVocabularyWhere(actor)`. It excludes entries the user has introduced, marked known or hidden, and archived shared entries. It honours `UserCategoryPref.enabled`, falling back to `RoadmapCategory.enabled`. The "favorites" source reads `VocabularyProgress.isFavorite` for that user.

- [ ] **Step 1: Write the failing tests.** Cover:
  - B cannot read or act on A's session (404);
  - A's daily session never introduces B's private words;
  - disabling a category for A does not change B's new-word picks;
  - the favorites session uses only A's favourites.
    Also adapt the existing session tests to the new signatures.
- [ ] **Step 2: Run them and confirm they fail.**
- [ ] **Step 3: Implement the changes and convert all callers.**
- [ ] **Step 4: Run** `session` and `learning-gaps`. Expected: PASS.
- [ ] **Step 5: Commit** with message "Scope learning sessions and practice attempts per user".

### Task 9: Stats, roadmap, and learning paths

**Files:**

- Modify: `src/server/stats/service.ts`, `src/server/roadmap/{service,paths}.ts`, routes `api/stats/**` and `api/roadmap/**`
- Test: update `stats-overview.test.ts` and `roadmap-paths.test.ts`

**Interfaces:**

- Produces:
  - every function in `stats/service.ts` takes `userId` first;
  - `getRoadmap(userId)` merges `RoadmapCategory` defaults with `UserCategoryPref`;
  - `updateRoadmapCategory(userId, key, data)` upserts `UserCategoryPref`;
  - `getPlacementSample(actor)`, `applyPlacementResults(actor, …)`;
  - path functions take `userId`.

- [ ] **Step 1: Write the failing tests.** Cover: A's statistics, calendar, records and weekly goal ignore B's activity; A's category toggle does not change B's roadmap; placement marks only A's words as known.
- [ ] **Step 2: Run them and confirm they fail.**
- [ ] **Step 3: Implement the changes and convert all callers.**
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** with message "Scope statistics and roadmap per user".

### Task 10: AI access gate, tutor, AI services, and import

**Files:**

- Modify: `src/server/ai/{runtime,services,tutor}.ts`, `src/server/import/service.ts`, routes `api/ai/**`, `api/tutor/**` and `api/import/**`, and AI-facing components (hide or disable AI buttons when `prefs.aiEnabled` is false, and show the `AI_NOT_ALLOWED` message)
- Test: `tests/integration/ai-access.test.ts`, update `ai-import-backup.test.ts`

**Interfaces:**

- Produces:
  - `runStructured<T>(actor: Actor, t: StructuredTask<T>)`, `runChat(actor, task, system, messages, maxOutputTokens?)`. Both throw `AIError("AI_NOT_ALLOWED")` before any cache lookup or provider call when `!canUseAi(actor)`;
  - `generateReadingExercise` and `generateQuizFromText` set `Exercise.userId = actor.id`; shared exercises keep `userId = null` and stay readable by everyone;
  - `cacheKey({ ...parts, userId })`. `AIResponseCache.userId` and `AIUsageLog.userId` are set to the caller;
  - every function in `ai/services.ts` and `ai/tutor.ts` takes `actor: Actor` first, and conversations and quizzes are scoped by `actor.id`;
  - `createImportJob(actor, opts)`, `getImportJob(userId, id)`, `listImportJobs(userId)`, `processNextImportItem(userId, jobId)`, `setImportJobStatus(userId, …)`, `retryImportItem(userId, …)`, `updateImportItem(userId, …)`, `saveImportItems(actor, jobId, …)`, `completeImportItemsWithAi(actor, …)`.
- `saveImportItems` follows spec §7.4:
  - a headword visible in the shared scope is queued for the user, and the pasted context becomes their `sourceContext`;
  - the draft item status becomes `"EXISTS_SHARED"`;
  - otherwise it creates a private entry, or a shared entry when the actor is an ADMIN.

- [ ] **Step 1: Write the failing tests.**

```ts
it.each(AI_ROUTES)("USER without aiAccess gets 403 AI_NOT_ALLOWED on %s and the mock provider is never called", …);
it("admin grants aiAccess → same call succeeds (mock)", …);
it("cache entries are per user: B never receives A's cached response", …);
it("B cannot read A's tutor conversation or saved quizzes (404)", …);
it("USER import of a shared headword queues it with sourceContext, creates no duplicate", …);
it("USER import of a new headword creates a private entry invisible to others", …);
```

`AI_ROUTES` lists every route under `api/ai/**`, `api/tutor/**` (POST) and `api/vocabulary/[id]/enrich`, plus `api/import` with `useAi`.

- [ ] **Step 2: Run them and confirm they fail.**
- [ ] **Step 3: Implement the changes and convert all callers.**
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** with message "Gate AI per user and scope tutor, AI cache and imports".

### Task 11: Backup and restore per user

**Files:**

- Modify: `src/server/backup/service.ts`, `src/app/api/backup/route.ts`, the settings backup UI
- Test: update `ai-import-backup.test.ts`, and add fixture `tests/fixtures/backup-v1.json` (a small single-user backup in today's format)

**Interfaces:**

- Produces:
  - `BACKUP_FORMAT_VERSION = 2`;
  - `createBackup(userId): Promise<BackupV2>`. It contains that user's rows from every per-user table, their private vocabulary with its content, and their private tags. It never contains `User`, `OAuthAccount`, `AuthSession`, `SystemSetting`, email or password hash;
  - `parseBackup(input: unknown): BackupV1 | BackupV2`;
  - `previewRestore(actor, input)`, `restoreBackup(actor, input, mode: "replace" | "merge")`;
  - `writeSafetyBackup(userId, reason)` writes under `data/backups/<userId>/`;
  - `listSafetyBackups(userId)`.
- Restoring v1 maps every learner row to `actor.id`. Its vocabulary goes to the shared scope with a fill-only merge when the actor is an ADMIN, and to the private scope otherwise. `replace` deletes only the actor's own rows and private entries.

- [ ] **Step 1: Write the failing tests.** Cover:
  - A's backup contains no B rows and no auth data (assert by searching the JSON for B's id and for `"passwordHash"`);
  - replace-restore of A's backup leaves B untouched;
  - the v1 fixture restores into the admin with shared vocabulary, and into a USER as private entries;
  - the safety backup is written under the user's folder.
- [ ] **Step 2: Run them and confirm they fail.**
- [ ] **Step 3: Implement the changes.** Afterwards `pnpm typecheck` must be clean apart from pages and components, which Task 12 handles.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** with message "Make backup and restore per user and accept v1 backups".

### Task 12: Pages, proxy, account and admin UI

**Files:**

- Create:
  - `src/proxy.ts`;
  - the `(auth)` group: layout, `login/page.tsx`, `register/page.tsx`;
  - `(app)/account/page.tsx`, `(app)/admin/page.tsx`;
  - `src/server/auth/admin.ts`;
  - routes `api/admin/users`, `api/admin/users/[id]`, `api/admin/users/[id]/password`, `api/admin/settings`;
  - the components listed in File structure.
- Modify:
  - `(app)/layout.tsx`, `(focus)/layout.tsx`, every page under `src/app/(app)` and `src/app/(focus)`;
  - `src/components/app/app-shell.tsx`, for the user menu with Account, Admin (ADMIN only) and Sign out;
  - `settings-view.tsx`, which drops the system AI fields;
  - the 8 `src/app` files that call `prisma.` directly (`rg -l "prisma\." src/app`).
- Test: `tests/integration/admin.test.ts`, `tests/unit/components.test.tsx` (login form renders the Google button only when `googleEnabled`)

**Interfaces:**

- Produces:
  - `listUsers(query: { q?: string; page?: number }): Promise<{ users: AdminUserRow[]; total: number }>`. Each `AdminUserRow` has `{ id, email, name, role, aiAccess, createdAt, lastLoginAt, disabled, hasPassword, hasGoogle }`, and the unclaimed legacy owner is excluded;
  - `updateUser(adminId: string, userId: string, patch: { role?: Role; aiAccess?: boolean; disabled?: boolean }): Promise<AdminUserRow>`. It throws 409 when the change would leave no enabled, claimed ADMIN. Disabling a user calls `invalidateUserSessions`;
  - `adminResetPassword(adminId, userId): Promise<{ temporaryPassword: string }>`. The temporary password is 16 random characters, all of the user's sessions are invalidated, and the plaintext is returned once.
- Pages:
  - every server page calls `requirePageUser()` itself (layouts do not protect page data fetches);
  - `/admin` calls `requirePageAdmin()`;
  - `/login` and `/register` redirect to `/` when already signed in;
  - `/register` shows the "Setup code (administrators only)" field only when `setupPending`.
- `src/proxy.ts`:
  - matcher excludes `_next/static`, `_next/image`, `favicon.ico`, `/api/**`, `/login` and `/register`;
  - with no `vf_session` cookie it redirects to `/login?next=<path+search>`;
  - otherwise it sets the request header `x-vf-path`.

- [ ] **Step 1: Write the failing tests.** Cover: last-admin guard; disabling kills sessions; reset password returns a working temporary password; a USER gets 403 on every `api/admin/**` route; `listUsers` excludes the legacy owner while it is unclaimed.
- [ ] **Step 2: Run them and confirm they fail.**
- [ ] **Step 3: Implement the changes and convert every page.**
- [ ] **Step 4: Run** `pnpm verify`. Expected: all green: typecheck, lint, unit, integration, build. Fix any remaining callers.
- [ ] **Step 5: Commit** with message "Add sign-in pages, account and admin screens; require a user on every page".

### Task 13: Route isolation suite

**Files:**

- Create: `tests/integration/isolation.manifest.ts`, `tests/integration/isolation.test.ts`

**Interfaces:**

- Consumes: `createTestUser`, `authedRequest` and every route module.
- Produces:
  - `type IsolationCase = { route: string; method: "GET"|"POST"|"PUT"|"PATCH"|"DELETE"; kind: "public" | "admin" | "own-list" | "by-id"; params?: (fx: Fixture) => Record<string,string>; body?: (fx: Fixture) => unknown; query?: string }`;
  - `MANIFEST: IsolationCase[]`;
  - `buildFixture(a: AuthUser): Promise<Fixture>`. It gives A one of everything: a private word with a unique marker headword `zz-a-private`, a favourite and a note on a shared word, a session, a card, a review, a collection, a path, a conversation, a quiz, an import job, an AI exercise, a saved example and a safety backup.

- [ ] **Step 1: Write the test.**

```ts
it("manifest covers every exported handler", () => {
  const found = globSync("src/app/api/**/route.ts").flatMap(f => exportedMethods(f).map(m => `${m} ${toRoute(f)}`));
  expect(MANIFEST.map(c => `${c.method} ${c.route}`).sort()).toEqual(found.sort());
});
it.each(MANIFEST.filter(c => c.kind === "by-id"))("B → A's id: $method $route is 404/403 and A is unchanged", async (c) => {
  const before = await snapshotOf(a.id);
  const res = await call(c, b, fx);
  expect([403, 404]).toContain(res.status);
  expect(await snapshotOf(a.id)).toEqual(before);
});
it.each(MANIFEST.filter(c => c.kind === "own-list"))("B's $method $route never contains A's markers", async (c) => {
  const text = await (await call(c, b, fx)).text();
  for (const m of fx.markers) expect(text).not.toContain(m);
});
it.each(MANIFEST.filter(c => c.kind !== "public"))("no cookie → 401: $method $route", …);
```

`snapshotOf(userId)` returns the row counts and the max `updatedAt` per per-user table for that user. `exportedMethods` reads the module's exports.

- [ ] **Step 2: Run it.** Run `pnpm vitest run --project integration tests/integration/isolation.test.ts`. Any failure is a real leak: fix it in the owning service, not in the test.
- [ ] **Step 3: Commit** with message "Add route-by-route data isolation suite".

### Task 14: End-to-end tests, docs, Docker

**Files:**

- Modify: `e2e/global-setup.ts`, `e2e/helpers.ts`, every existing `e2e/*.spec.ts`, `docker-compose.yml`, `Dockerfile` (if env passthrough is needed), `README.md`, `CLAUDE.md`, `docs/DECISIONS.md`, `docs/PROGRESS.md`, `docs/TESTING.md`, `docs/AI_ARCHITECTURE.md`
- Create: `e2e/06-auth.spec.ts`

**Interfaces:**

- `global-setup` registers `e2e-admin@example.com` with the setup code. It reads the code by calling `ensureSetupCode()` directly against the e2e DB before the server starts. It saves `storageState` to `e2e/.data/admin.json`, which the existing specs use.

- [ ] **Step 1: Write `06-auth.spec.ts`.** Cover:
  - a signed-out visit to `/learn` redirects to `/login?next=%2Flearn`;
  - register and land on `/`;
  - sign out, sign back in, and return to `next`;
  - two browser contexts (admin and a new user): the user's dashboard shows 0 reviews while the admin has progress;
  - the admin grants AI on `/admin`, and the user's tutor send button becomes enabled (mock).
- [ ] **Step 2: Run e2e.** Run `pnpm test:e2e`. Expected: all specs pass, including the existing 20.
- [ ] **Step 3: Update the docs.**
  - **README:** setup code, `ADMIN_EMAIL`, `admin:promote`, Google OAuth client steps with redirect URI `${APP_URL}/api/auth/google/callback`, and the "do not expose to the Internet before phases 2–3" warning.
  - **CLAUDE.md:** replace "no auth" with the userId conversion rule and the `route`/`publicRoute`/`adminRoute` choice.
  - **DECISIONS:** self-written auth (rejected options), shared library, setup-code claim.
  - **PROGRESS:** phase 1 done, phases 2–3 next.
  - **TESTING:** the isolation manifest rule.
  - **docker-compose:** pass the four env vars and keep `127.0.0.1`.
- [ ] **Step 4: Verify the Docker build.** Run `docker compose -p vocabflow-auth build` and `pnpm verify`. Expected: green.
- [ ] **Step 5: Upgrade the real database.** Copy the real DB as in Task 2 Step 7, run the migration on the copy, start `pnpm dev:qa`-style against the copy, claim with the setup code, and check that the dashboard shows the existing words and progress. Then **stop and ask the user** before running `pnpm db:migrate` on `data/vocabflow.db`. With their yes, run it; `scripts/backup-db.ts` saves a backup first.
- [ ] **Step 6: Commit** with message "Update e2e, Docker and docs for multi-user accounts".
