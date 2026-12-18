import { ForgotPasswordForm } from "@/components/auth/email-forms";
import { emailEnabled } from "@/server/email/config";

export const dynamic = "force-dynamic";
export const metadata = { title: "Forgot password" };

export default function ForgotPasswordPage() {
  return <ForgotPasswordForm emailEnabled={emailEnabled()} />;
}
