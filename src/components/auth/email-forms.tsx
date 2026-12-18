"use client";

import { CheckCircle2, Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, errorMessage } from "@/lib/client/api";
import { FORGOT_PASSWORD_HINT } from "./login-form";

const PASSWORD_MIN = 10;

type LinkPurpose = "verify" | "reset";
const storageKey = (purpose: LinkPurpose) => `vf-link-${purpose}`;

/**
 * The one-time token from `#token=…`, removed from the address bar so it is not left in the visible
 * URL (the fragment never reaches the server: logs, Referer). It is kept in this tab's
 * sessionStorage, so a reload, or signing in first, does not lose a link that still works.
 */
function takeLinkToken(purpose: LinkPurpose): string {
  const fromHash = new URLSearchParams(window.location.hash.slice(1)).get("token");
  if (window.location.hash) window.history.replaceState(null, "", window.location.pathname + window.location.search);
  try {
    if (fromHash) window.sessionStorage.setItem(storageKey(purpose), fromHash);
    return fromHash ?? window.sessionStorage.getItem(storageKey(purpose)) ?? "";
  } catch {
    return fromHash ?? ""; // storage blocked: the link still works once, without surviving a reload
  }
}

function forgetLinkToken(purpose: LinkPurpose) {
  try {
    window.sessionStorage.removeItem(storageKey(purpose));
  } catch {
    // storage blocked: nothing was kept
  }
}

function Heading({ title, text }: { title: string; text?: string }) {
  return (
    <div>
      <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
      {text && <p className="text-muted-foreground mt-1 text-[14px]">{text}</p>}
    </div>
  );
}

function Alert({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="bg-destructive/10 text-destructive rounded-lg px-3 py-2 text-[13px]">
      {children}
    </p>
  );
}

function Success({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="bg-success/10 flex gap-2 rounded-lg px-3 py-2 text-[13px]">
      <CheckCircle2 className="text-success mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

function BackToSignIn() {
  return (
    <p className="text-muted-foreground text-center text-[13.5px]">
      <Link href="/login" className="text-primary font-medium hover:underline">
        Back to sign in
      </Link>
    </p>
  );
}

/** `/forgot-password`: ask for a reset link. Answers the same whether or not the address has an account. */
export function ForgotPasswordForm({ emailEnabled }: { emailEnabled: boolean }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  if (!emailEnabled) {
    return (
      <div className="space-y-5">
        <Heading title="Forgot your password?" text={FORGOT_PASSWORD_HINT} />
        <BackToSignIn />
      </div>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      await api("/api/auth/forgot-password", { method: "POST", body: { email } });
      setSent(true);
    } catch (err) {
      setMessage(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <Heading title="Forgot your password?" text="Enter your email address and we'll send you a link to choose a new password." />
      {message && <Alert>{message}</Alert>}
      {sent ? (
        <Success>
          If an account uses <strong className="break-all">{email.trim()}</strong>, a reset link is on its way. It works for 1 hour. Check
          your spam folder if it doesn&apos;t arrive.
        </Success>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="forgot-email">Email</Label>
            <Input id="forgot-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <Button type="submit" className="h-10 w-full" disabled={busy || !email.trim()}>
            {busy && <Loader2 className="animate-spin" />} Send reset link
          </Button>
        </form>
      )}
      <BackToSignIn />
    </div>
  );
}

type LinkState = "checking" | "ready" | "invalid";

/** `/reset-password#token=…`: choose a new password with a reset link. */
export function ResetPasswordForm() {
  const token = useRef<string | null>(null);
  const [state, setState] = useState<LinkState>("checking");
  const [linkError, setLinkError] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    // The ref keeps the token across React's development double-run of effects.
    token.current ??= takeLinkToken("reset");
    let active = true;
    api("/api/auth/reset-password", { method: "POST", body: { token: token.current } })
      .then(() => active && setState("ready"))
      .catch((err: unknown) => {
        if (!active) return;
        setLinkError(errorMessage(err));
        setState("invalid");
      });
    return () => {
      active = false;
    };
  }, []);

  const tooShort = password.length > 0 && password.length < PASSWORD_MIN;
  const mismatch = repeat.length > 0 && repeat !== password;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < PASSWORD_MIN || password !== repeat) return;
    setBusy(true);
    setMessage(null);
    try {
      await api("/api/auth/reset-password", { method: "POST", body: { token: token.current, password } });
      forgetLinkToken("reset");
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/login?reset=1");
    } catch (err) {
      setMessage(errorMessage(err));
      setBusy(false);
    }
  };

  if (state === "checking") {
    return (
      <div className="text-muted-foreground flex items-center gap-2 text-[14px]" role="status">
        <Loader2 className="size-4 animate-spin" aria-hidden /> Checking your link…
      </div>
    );
  }
  if (state === "invalid") {
    return (
      <div className="space-y-5">
        <Heading title="This link doesn't work" />
        <Alert>{linkError}</Alert>
        <Button asChild className="h-10 w-full">
          <Link href="/forgot-password">Send a new link</Link>
        </Button>
        <BackToSignIn />
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <Heading title="Choose a new password" text="You'll be signed out on every device and can then sign in with the new password." />
      {message && <Alert>{message}</Alert>}
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="reset-password">New password</Label>
          <Input
            id="reset-password"
            type="password"
            autoComplete="new-password"
            required
            value={password}
            aria-invalid={tooShort}
            aria-describedby="reset-password-hint"
            onChange={(e) => setPassword(e.target.value)}
          />
          <p id="reset-password-hint" className={tooShort ? "text-destructive text-[12.5px]" : "text-muted-foreground text-[12.5px]"}>
            At least {PASSWORD_MIN} characters.
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="reset-repeat">Repeat new password</Label>
          <Input
            id="reset-repeat"
            type="password"
            autoComplete="new-password"
            required
            value={repeat}
            aria-invalid={mismatch}
            onChange={(e) => setRepeat(e.target.value)}
          />
          {mismatch && <p className="text-destructive text-[12.5px]">The passwords don&apos;t match.</p>}
        </div>
        <Button type="submit" className="h-10 w-full" disabled={busy || password.length < PASSWORD_MIN || password !== repeat}>
          {busy && <Loader2 className="animate-spin" />} Save new password
        </Button>
      </form>
    </div>
  );
}

/**
 * One request per link for the life of the page, however often the effect runs (React's
 * development double-run, remounts): a link is used up by its first request.
 */
const confirmations = new Map<string, Promise<unknown>>();
function confirmOnce(token: string): Promise<unknown> {
  let request = confirmations.get(token);
  if (!request) {
    request = api("/api/auth/verify-email", { method: "POST", body: { token } }).finally(() => forgetLinkToken("verify"));
    confirmations.set(token, request);
  }
  return request;
}

/**
 * `/verify-email#token=…`: confirm the signed-in user's address as soon as the page opens. A link
 * only works for the account it was sent for, so signed out it asks to sign in first (and keeps the
 * link for this tab); see `confirmEmail` for why.
 */
export function VerifyEmailView({ signedIn }: { signedIn: boolean }) {
  const [state, setState] = useState<"checking" | "done" | "invalid">("checking");
  const [linkError, setLinkError] = useState<string | null>(null);

  useEffect(() => {
    const token = takeLinkToken("verify");
    if (!signedIn) return;
    let active = true;
    confirmOnce(token)
      .then(() => {
        if (active) setState("done");
      })
      .catch((err: unknown) => {
        if (!active) return;
        setLinkError(errorMessage(err));
        setState("invalid");
      });
    return () => {
      active = false;
    };
  }, [signedIn]);

  if (!signedIn) {
    return (
      <div className="space-y-5">
        <Heading
          title="Sign in to confirm your email address"
          text="For your safety, a confirmation link only works while you are signed in to the account it was sent for. If you did not create a VocabFlow account, you can close this page."
        />
        <Button asChild className="h-10 w-full">
          <Link href="/login?next=%2Fverify-email">Sign in</Link>
        </Button>
      </div>
    );
  }
  if (state === "checking") {
    return (
      <div className="text-muted-foreground flex items-center gap-2 text-[14px]" role="status">
        <Loader2 className="size-4 animate-spin" aria-hidden /> Confirming your email address…
      </div>
    );
  }
  if (state === "invalid") {
    return (
      <div className="space-y-5">
        <Heading
          title="This link doesn't work"
          text="It may have expired, been replaced by a newer one, or have been sent for a different account. You can send a new link from your Account page."
        />
        <Alert>{linkError}</Alert>
        <Button asChild className="h-10 w-full">
          <Link href="/account">Go to Account</Link>
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <Heading title="Email address confirmed" />
      <Success>Thank you. Your email address is confirmed.</Success>
      <Button asChild className="h-10 w-full">
        <Link href="/">Continue to VocabFlow</Link>
      </Button>
    </div>
  );
}
