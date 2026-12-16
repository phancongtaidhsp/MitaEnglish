import { route } from "@/server/http";
import { planDailySession } from "@/server/session/service";

export const GET = route(async (req, _params, user) => {
  const minutes = Number(req.nextUrl.searchParams.get("minutes"));
  return planDailySession(user.id, { availableMinutes: Number.isFinite(minutes) && minutes > 0 ? minutes : undefined });
});
