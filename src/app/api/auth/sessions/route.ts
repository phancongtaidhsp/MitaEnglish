import { listUserSessions } from "@/server/auth/session";
import { route } from "@/server/http";

export const GET = route(async (_req, _params, user) => ({ sessions: await listUserSessions(user.id, user.sessionId) }));
