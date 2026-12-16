import { requirePageUser } from "@/server/auth/current-user";
import { ReviewRunner } from "@/components/learn/review-runner";

export const metadata = { title: "Review session" };

export default async function ReviewSessionPage() {
  await requirePageUser();
  return <ReviewRunner />;
}
