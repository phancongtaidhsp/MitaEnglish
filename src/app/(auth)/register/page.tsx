import { redirect } from "next/navigation";
import { RegisterForm } from "@/components/auth/register-form";
import { getCurrentUser } from "@/server/auth/current-user";
import { googleConfigured } from "@/server/auth/google";
import { safeNextPath } from "@/server/auth/redirect";
import { isLegacyOwnerUnclaimed } from "@/server/auth/setup-code";

export const dynamic = "force-dynamic";
export const metadata = { title: "Create account" };

export default async function RegisterPage({ searchParams }: { searchParams: Promise<{ next?: string; setup?: string }> }) {
  const sp = await searchParams;
  const next = safeNextPath(typeof sp.next === "string" ? sp.next : null);
  if (await getCurrentUser()) redirect(next);
  // The admin setup code field only on /register?setup=1 (linked from nowhere), and only while the
  // first administrator account is unclaimed: normal sign-up never shows it.
  const showSetupCode = sp.setup === "1" && (await isLegacyOwnerUnclaimed());
  return <RegisterForm googleEnabled={googleConfigured()} showSetupCode={showSetupCode} next={next} />;
}
