import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/login-form";
import { getCurrentUser } from "@/server/auth/current-user";
import { googleConfigured } from "@/server/auth/google";
import { safeNextPath } from "@/server/auth/redirect";
import { emailEnabled } from "@/server/email/config";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string; deleted?: string; reset?: string }>;
}) {
  const sp = await searchParams;
  const next = safeNextPath(typeof sp.next === "string" ? sp.next : null);
  // A validated session, never mere cookie presence: a stale cookie must show the form, not loop.
  if (await getCurrentUser()) redirect(next);
  return (
    <LoginForm
      googleEnabled={googleConfigured()}
      next={next}
      error={sp.error === "google" ? "google" : null}
      accountDeleted={sp.deleted === "1"}
      passwordReset={sp.reset === "1"}
      emailEnabled={emailEnabled()}
    />
  );
}
