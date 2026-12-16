import { route } from "@/server/http";
import { getPersonalRecords, getWeeklyGoal } from "@/server/stats/service";

/** All-time personal records plus the current weekly goal (null when gamification is off). */
export const GET = route(async (_req, _params, user) => {
  const [records, weeklyGoal] = await Promise.all([getPersonalRecords(user.id), getWeeklyGoal(user.id)]);
  return { records, weeklyGoal };
});
