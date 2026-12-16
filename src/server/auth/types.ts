export type Role = "USER" | "ADMIN";

export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  role: Role;
  aiAccess: boolean;
  hasPassword: boolean;
  sessionId: string;
}

export type Actor = Pick<AuthUser, "id" | "role" | "aiAccess">;

/** What the browser may see about the signed-in user: `sessionId` is the token hash and stays server-side. */
export type PublicUser = Omit<AuthUser, "sessionId">;

export function toPublicUser(user: AuthUser): PublicUser {
  const { sessionId: _sessionId, ...rest } = user;
  return rest;
}

/** Body of `GET /api/auth/me`. */
export interface MeResponse {
  user: PublicUser | null;
  googleEnabled: boolean;
  /** The legacy owner is still unclaimed: /register shows the setup code field. */
  setupPending: boolean;
}
