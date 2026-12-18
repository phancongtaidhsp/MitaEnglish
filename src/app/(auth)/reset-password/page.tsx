import { ResetPasswordForm } from "@/components/auth/email-forms";

export const dynamic = "force-dynamic";
export const metadata = { title: "Choose a new password" };

/** Opened from a reset email; the token is in the URL fragment and read by the form. */
export default function ResetPasswordPage() {
  return <ResetPasswordForm />;
}
