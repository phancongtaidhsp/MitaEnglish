import { notFound } from "next/navigation";
import { SessionRunner, type SessionState } from "@/components/learn/session-runner";
import { getSessionState } from "@/server/session/service";

export const metadata = { title: "Learning session" };

export default async function SessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const state = await getSessionState(id).catch(() => null);
  if (!state) notFound();
  return <SessionRunner initial={JSON.parse(JSON.stringify(state)) as SessionState} />;
}
