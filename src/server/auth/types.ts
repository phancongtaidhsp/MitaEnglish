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
