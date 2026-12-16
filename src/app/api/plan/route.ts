import { route } from "@/server/http";
import { planDailySession } from "@/server/session/service";

export const GET = route(async (req) => {
  const minutes = Number(req.nextUrl.searchParams.get("minutes"));
  return planDailySession({ availableMinutes: Number.isFinite(minutes) && minutes > 0 ? minutes : undefined });
});
