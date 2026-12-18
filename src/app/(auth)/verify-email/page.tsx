import { VerifyEmailView } from "@/components/auth/email-forms";
import { getCurrentUser } from "@/server/auth/current-user";

export const dynamic = "force-dynamic";
export const metadata = { title: "Confirm email address" };

/** Opened from a confirmation email, signed in or not; the token is in the URL fragment. */
export default async function VerifyEmailPage() {
  return <VerifyEmailView signedIn={(await getCurrentUser()) !== null} />;
}
