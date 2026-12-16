/** Shared by `src/proxy.ts` (which must stay free of database imports) and the auth module. */

/** httpOnly session cookie holding the raw session token. */
export const SESSION_COOKIE = "vf_session";

/** Request header set by `src/proxy.ts` with the requested path + query, used for the login redirect. */
export const PATH_HEADER = "x-vf-path";
