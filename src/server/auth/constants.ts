/**
 * Shared by `src/proxy.ts` (which must stay free of database imports), the auth module and the
 * scripts (which run without the `react-server` condition): no `server-only`, no Prisma imports.
 */

/** httpOnly session cookie holding the raw session token. */
export const SESSION_COOKIE = "vf_session";

/** Request header set by `src/proxy.ts` with the requested path + query, used for the login redirect. */
export const PATH_HEADER = "x-vf-path";

/** Pre-created by the multi-user migration; owns all pre-existing learner data until claimed. */
export const LEGACY_OWNER_ID = "legacy-owner";
/** Placeholder email of the unclaimed legacy owner (`.invalid` can never be signed up). */
export const LEGACY_OWNER_EMAIL = "owner@vocabflow.invalid";
