import { route } from "@/server/http";
import { getReviewForecast } from "@/server/srs/review-service";

export const GET = route(async (req, _params, user) => {
  const days = Math.min(90, Math.max(1, Number(req.nextUrl.searchParams.get("days") ?? 30) || 30));
  return getReviewForecast(user.id, days);
});
