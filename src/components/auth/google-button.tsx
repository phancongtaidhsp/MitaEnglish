"use client";

import { Loader2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { api, errorMessage } from "@/lib/client/api";

/** `path` with `?next=` unless `next` is the default "/". */
export function withNext(path: string, next: string): string {
  return next === "/" ? path : `${path}?next=${encodeURIComponent(next)}`;
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.1A6.6 6.6 0 0 1 5.5 12c0-.73.13-1.44.34-2.1V7.06H2.18A11 11 0 0 0 1 12c0 1.78.43 3.46 1.18 4.94l3.66-2.84z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.3 9.14 5.38 12 5.38z"
      />
    </svg>
  );
}

/**
 * "Continue with Google". Without a setup code it is a plain link to `GET /api/auth/google`.
 * With one (register page, claiming the first admin account) it posts the code to
 * `POST /api/auth/google`, which keeps it in an httpOnly cookie instead of the URL, then follows
 * the returned Google URL.
 */
export function GoogleButton({ next, setupCode, onError }: { next: string; setupCode?: string; onError?: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const code = setupCode?.trim();
  if (!code) {
    return (
      <Button asChild variant="outline" className="h-10 w-full">
        <a href={withNext("/api/auth/google", next)}>
          <GoogleIcon /> Continue with Google
        </a>
      </Button>
    );
  }
  return (
    <Button
      type="button"
      variant="outline"
      className="h-10 w-full"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const { url } = await api<{ url: string }>("/api/auth/google", { method: "POST", body: { next, setupCode: code } });
          window.location.assign(url);
        } catch (e) {
          setBusy(false);
          onError?.(errorMessage(e));
        }
      }}
    >
      {busy ? <Loader2 className="animate-spin" /> : <GoogleIcon />} Continue with Google
    </Button>
  );
}

/** "or" divider between the Google button and the email form. */
export function OrDivider() {
  return (
    <div className="text-muted-foreground flex items-center gap-3 text-[12px]" aria-hidden>
      <span className="bg-border h-px flex-1" />
      or
      <span className="bg-border h-px flex-1" />
    </div>
  );
}
