"use client";

import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, errorMessage } from "@/lib/client/api";
import { GoogleButton, OrDivider, withNext } from "./google-button";

export const FORGOT_PASSWORD_HINT = "Sign in with Google or ask an administrator to reset your password.";
const GOOGLE_FAILED = "Google sign-in failed. Please try again.";

/** Email + password sign-in, plus Google when it is configured on the server. */
export function LoginForm({
  googleEnabled,
  next,
  error,
  accountDeleted = false,
  passwordReset = false,
  emailEnabled = false,
}: {
  googleEnabled: boolean;
  next: string;
  error: "google" | null;
  /** Shown after `/login?deleted=1`: the account was just deleted. */
  accountDeleted?: boolean;
  /** Shown after `/login?reset=1`: the password was just changed with a reset link. */
  passwordReset?: boolean;
  /** The server can send email: "Forgot your password?" links to the reset page. */
  emailEnabled?: boolean;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(error === "google" ? GOOGLE_FAILED : null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      await api("/api/auth/login", { method: "POST", body: { email, password } });
      // Full navigation: every server component renders again with the new session.
      window.location.assign(next);
    } catch (err) {
      setMessage(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Sign in</h1>
        <p className="text-muted-foreground mt-1 text-[14px]">Welcome back. Continue where you left off.</p>
      </div>
      {passwordReset && !message && (
        <p role="status" className="bg-success/10 rounded-lg px-3 py-2 text-[13px]">
          Your password was changed. Sign in with the new password.
        </p>
      )}
      {accountDeleted && !message && (
        <p role="status" className="bg-success/10 rounded-lg px-3 py-2 text-[13px]">
          Your account and all its data were deleted.
        </p>
      )}
      {message && (
        <p role="alert" className="bg-destructive/10 text-destructive rounded-lg px-3 py-2 text-[13px]">
          {message}
        </p>
      )}
      {googleEnabled && (
        <>
          <GoogleButton next={next} />
          <OrDivider />
        </>
      )}
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="login-email">Email</Label>
          <Input id="login-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="login-password">Password</Label>
          <Input
            id="login-password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {emailEnabled ? (
            <p className="text-[12.5px]">
              <Link href="/forgot-password" className="text-primary font-medium hover:underline">
                Forgot your password?
              </Link>
            </p>
          ) : (
            <p className="text-muted-foreground text-[12.5px]">
              Forgot your password? <span>{FORGOT_PASSWORD_HINT}</span>
            </p>
          )}
        </div>
        <Button type="submit" className="h-10 w-full" disabled={busy || !email || !password}>
          {busy && <Loader2 className="animate-spin" />} Sign in
        </Button>
      </form>
      <p className="text-muted-foreground text-center text-[13.5px]">
        New to VocabFlow?{" "}
        <Link href={withNext("/register", next)} className="text-primary font-medium hover:underline">
          Create an account
        </Link>
      </p>
    </div>
  );
}
