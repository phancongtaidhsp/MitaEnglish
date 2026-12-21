import { route } from "@/server/http";
import { planDailySession } from "@/server/session/service";

export const GET = route(async (_req, _params, user) => planDailySession(user.id));
