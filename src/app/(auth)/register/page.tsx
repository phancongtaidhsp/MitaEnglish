import { redirect } from "next/navigation";
import { RegisterForm } from "@/components/auth/register-form";
import { getCurrentUser } from "@/server/auth/current-user";
import { googleConfigured } from "@/server/auth/google";
import { safeNextPath } from "@/server/auth/redirect";
import { isLegacyOwnerUnclaimed } from "@/server/auth/setup-code";

export const dynamic = "force-dynamic";
export const metadata = { title: "Create account" };

export default async function RegisterPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const sp = await searchParams;
  const next = safeNextPath(typeof sp.next === "string" ? sp.next : null);
  if (await getCurrentUser()) redirect(next);
  return <RegisterForm googleEnabled={googleConfigured()} setupPending={await isLegacyOwnerUnclaimed()} next={next} />;
}
