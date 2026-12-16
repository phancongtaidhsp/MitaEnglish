import { route } from "@/server/http";
import { getPersonalRecords, getWeeklyGoal } from "@/server/stats/service";

/** All-time personal records plus the current weekly goal (null when gamification is off). */
export const GET = route(async () => {
  const [records, weeklyGoal] = await Promise.all([getPersonalRecords(), getWeeklyGoal()]);
  return { records, weeklyGoal };
});
