import { route } from "@/server/http";
import { getMonthCalendar } from "@/server/stats/service";

/** Monthly learning calendar: `?month=YYYY-MM` (defaults to the current learning month). */
export const GET = route(async (req, _params, user) => getMonthCalendar(user.id, req.nextUrl.searchParams.get("month")));
