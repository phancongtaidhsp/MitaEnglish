import { notFound } from "next/navigation";
import { SessionRunner, type SessionState } from "@/components/learn/session-runner";
import { requirePageUser } from "@/server/auth/current-user";
import { AppError } from "@/server/errors";
import { getSessionState } from "@/server/session/service";

export const metadata = { title: "Learning session" };

export default async function SessionPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageUser();
  const { id } = await params;
  // Only a missing session is a 404; other failures reach the error boundary (with retry).
  const state = await getSessionState(user.id, id).catch((e: unknown) => {
    if (e instanceof AppError && e.status === 404) return null;
    throw e;
  });
  if (!state) notFound();
  return <SessionRunner initial={JSON.parse(JSON.stringify(state)) as SessionState} />;
}
