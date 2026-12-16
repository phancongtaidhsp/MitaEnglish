import { route } from "@/server/http";
import { getSettings } from "@/server/settings/service";
import { getStatistics, resolveRange } from "@/server/stats/service";
import { dayKey } from "@/lib/time";

export const GET = route(async (req, _params, user) => {
  const p = req.nextUrl.searchParams;
  const settings = await getSettings(user.id);
  const range = resolveRange(
    p.get("range") ?? undefined,
    p.get("from") ?? undefined,
    p.get("to") ?? undefined,
    dayKey(new Date(), settings.timezone),
  );
  return getStatistics(user.id, range);
});
