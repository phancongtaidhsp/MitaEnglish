"use client";

import { Loader2, MailWarning } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { api, errorMessage } from "@/lib/client/api";

/** Hook for the banner and the Account page: send a new confirmation link. */
export function useResendConfirmation() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const resend = async () => {
    setBusy(true);
    setResult(null);
    try {
      const res = await api<{ alreadyVerified: boolean }>("/api/auth/verify-email/resend", { method: "POST" });
      setResult({ ok: true, text: res.alreadyVerified ? "Your email address is already confirmed." : "Sent. Check your inbox." });
    } catch (err) {
      setResult({ ok: false, text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };
  return { busy, result, resend };
}

/** Shown on every app page until the user confirms their email address (it blocks nothing). */
export function ConfirmEmailBanner({ email }: { email: string }) {
  const { busy, result, resend } = useResendConfirmation();
  return (
    <div
      role="region"
      aria-label="Confirm your email address"
      className="bg-warning/10 border-warning/30 mb-5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-4 py-2.5 text-[13.5px]"
    >
      <MailWarning className="text-warning size-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">
        Please confirm your email address <strong className="break-all">{email}</strong> with the link in our email. No email?
      </p>
      {result ? (
        <span role="status" className={result.ok ? "text-muted-foreground" : "text-destructive"}>
          {result.text}
        </span>
      ) : (
        <Button size="sm" variant="outline" onClick={resend} disabled={busy}>
          {busy && <Loader2 className="animate-spin" />} Send a new link
        </Button>
      )}
    </div>
  );
}
