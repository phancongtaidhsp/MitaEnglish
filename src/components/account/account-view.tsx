"use client";

import { Bot, Download, KeyRound, Laptop, Loader2, LogOut, Save, Trash2, UserRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { UserAvatar } from "@/components/app/user-menu";
import { useResendConfirmation } from "@/components/auth/confirm-email-banner";
import { usePreferences } from "@/components/preferences";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AI_NOT_ALLOWED_MESSAGE } from "@/lib/ai-access";
import { api, errorMessage } from "@/lib/client/api";
import { formatDate, formatDateTime } from "@/lib/format";

export interface AccountSession {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  userAgent: string | null;
  current: boolean;
}

export interface AccountInfo {
  name: string | null;
  email: string;
  image: string | null;
  role: "USER" | "ADMIN";
  hasPassword: boolean;
  /** The email address is confirmed (Google, a confirmation link or a reset link). */
  emailVerified: boolean;
  /** The server can send email, so a confirmation link can be requested. */
  emailEnabled: boolean;
  googleLinked: boolean;
  /** Google sign-in is configured on this server. */
  googleEnabled: boolean;
  createdAt: string;
  /** The account has been granted AI access (admins always have it). */
  aiAllowed: boolean;
  /** AI works right now for this user (access, own switch, server configuration). */
  aiEnabled: boolean;
  aiReason: string | null;
}

function Card({
  title,
  description,
  icon: Icon,
  children,
}: {
  title: string;
  description?: string;
  icon: typeof UserRound;
  children: React.ReactNode;
}) {
  return (
    <section className="bg-card rounded-2xl border">
      <div className="flex items-start gap-3 border-b px-5 py-4">
        <Icon className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
        <div>
          <h2 className="font-semibold">{title}</h2>
          {description && <p className="text-muted-foreground mt-0.5 text-[13px]">{description}</p>}
        </div>
      </div>
      <div className="space-y-4 px-5 py-4">{children}</div>
    </section>
  );
}

/** A readable device label from a user agent string ("Chrome on macOS"), or the raw value. */
export function describeUserAgent(ua: string | null): string {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : null;
  const os = /iPhone|iPad/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Mac OS X|Macintosh/.test(ua)
        ? "macOS"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? ua.slice(0, 60);
}

function NameForm({ initial }: { initial: string }) {
  const router = useRouter();
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const trimmed = name.trim();
  return (
    <form
      className="flex flex-col gap-2 sm:flex-row sm:items-end"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await api("/api/auth/me", { method: "PATCH", body: { name } });
          toast.success("Name saved");
          router.refresh();
        } catch (err) {
          toast.error(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="flex-1 space-y-1.5">
        <Label htmlFor="account-name">Name</Label>
        <Input id="account-name" autoComplete="name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <Button type="submit" disabled={busy || !trimmed || trimmed === initial}>
        {busy ? <Loader2 className="animate-spin" /> : <Save />} Save
      </Button>
    </form>
  );
}

function PasswordForm({ hasPassword }: { hasPassword: boolean }) {
  const router = useRouter();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (next.length < 10) return setError("Password must be at least 10 characters.");
    if (next.length > 128) return setError("Password must be at most 128 characters.");
    if (next !== confirm) return setError("Passwords do not match.");
    setBusy(true);
    try {
      await api("/api/auth/password", { method: "PUT", body: hasPassword ? { current, next } : { next } });
      toast.success(hasPassword ? "Password changed" : "Password set", { description: "Your other devices were signed out." });
      setCurrent("");
      setNext("");
      setConfirm("");
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      {!hasPassword && (
        <p className="text-muted-foreground text-[13px]">You sign in with Google. Set a password to also sign in with your email.</p>
      )}
      {hasPassword && (
        <div className="space-y-1.5">
          <Label htmlFor="password-current">Current password</Label>
          <Input
            id="password-current"
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="password-next">New password</Label>
          <Input id="password-next" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="password-confirm">Confirm new password</Label>
          <Input
            id="password-confirm"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </div>
      </div>
      <p className="text-muted-foreground text-[12.5px]">10–128 characters. Your other devices will be signed out.</p>
      {error && (
        <p role="alert" className="text-destructive text-[13px]">
          {error}
        </p>
      )}
      <div className="flex justify-end">
        <Button type="submit" disabled={busy || !next || (hasPassword && !current)}>
          {busy && <Loader2 className="animate-spin" />} {hasPassword ? "Change password" : "Set password"}
        </Button>
      </div>
    </form>
  );
}

function SessionsList({ sessions, timezone }: { sessions: AccountSession[]; timezone: string }) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  if (sessions.length === 0) return <p className="text-muted-foreground text-[13.5px]">No open sessions.</p>;
  return (
    <ul className="divide-y">
      {sessions.map((s) => (
        <li key={s.id} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
          <div className="flex min-w-0 items-center gap-3">
            <Laptop className="text-muted-foreground size-4 shrink-0" aria-hidden />
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[14px] font-medium">
                <span className="truncate">{describeUserAgent(s.userAgent)}</span>
                {s.current && <Badge variant="secondary">This device</Badge>}
              </div>
              <div className="text-muted-foreground text-[12.5px]">
                Signed in {formatDate(s.createdAt, timezone)} · last active {formatDateTime(s.lastSeenAt, timezone)}
              </div>
            </div>
          </div>
          {!s.current && (
            <Button
              size="sm"
              variant="outline"
              disabled={pending === s.id}
              onClick={async () => {
                setPending(s.id);
                try {
                  await api(`/api/auth/sessions/${encodeURIComponent(s.id)}`, { method: "DELETE" });
                  toast.success("Signed out that device");
                  router.refresh();
                } catch (err) {
                  toast.error(errorMessage(err));
                } finally {
                  setPending(null);
                }
              }}
            >
              {pending === s.id ? <Loader2 className="animate-spin" /> : <LogOut />} Sign out
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * Immediate, permanent deletion of the signed-in account. Confirmed with the password, or by typing
 * the email for a Google-only account. A data download is offered first.
 */
function DeleteAccount({ email, hasPassword, isAdmin }: { email: string; hasPassword: boolean; isAdmin: boolean }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = (next: boolean) => {
    // Keep the dialog open while the request runs, so the outcome is always shown.
    if (busy) return;
    setOpen(next);
    if (!next) {
      setValue("");
      setError(null);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api("/api/account", { method: "DELETE", body: hasPassword ? { password: value } : { email: value } });
      // Full navigation: the session is gone, so the app shell must not render again.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/login?deleted=1");
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <>
      <div className="space-y-2 text-[13.5px]">
        <p>
          Deleting your account removes your words, reviews, progress, settings, collections, tutor conversations, imports and backups{" "}
          <b>immediately and permanently</b>. It cannot be undone.
        </p>
        {isAdmin && (
          <p className="text-muted-foreground">
            The shared library stays. If you are the last administrator, make someone else an administrator first.
          </p>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button asChild variant="outline">
          <a href="/api/backup">
            <Download /> Download my data first
          </a>
        </Button>
        <Button variant="destructive" onClick={() => setOpen(true)}>
          <Trash2 /> Delete account
        </Button>
      </div>

      <Dialog open={open} onOpenChange={close}>
        <DialogContent>
          <form onSubmit={submit} noValidate>
            <DialogHeader>
              <DialogTitle>Delete your account permanently?</DialogTitle>
              <DialogDescription>
                Everything in this account is deleted right away. This cannot be undone.{" "}
                {hasPassword ? "Enter your password to confirm." : `Type ${email} to confirm.`}
              </DialogDescription>
            </DialogHeader>
            <div className="my-4 space-y-1.5">
              <Label htmlFor="delete-confirm">{hasPassword ? "Password" : "Email address"}</Label>
              <Input
                id="delete-confirm"
                type={hasPassword ? "password" : "email"}
                autoComplete={hasPassword ? "current-password" : "off"}
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
              {error && (
                <p role="alert" className="text-destructive text-[13px]">
                  {error}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => close(false)} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" disabled={busy || !value.trim()}>
                {busy ? <Loader2 className="animate-spin" /> : <Trash2 />} Delete permanently
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

function EmailStatus({ verified, canSend }: { verified: boolean; canSend: boolean }) {
  const { busy, result, resend } = useResendConfirmation();
  if (verified) return <>Confirmed</>;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span>Not confirmed</span>
      {canSend &&
        (result ? (
          <span role="status" className={cn("text-[13px]", result.ok ? "text-muted-foreground" : "text-destructive")}>
            {result.text}
          </span>
        ) : (
          <Button size="sm" variant="outline" onClick={resend} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} Send confirmation link
          </Button>
        ))}
    </span>
  );
}

export function AccountView({ account, sessions }: { account: AccountInfo; sessions: AccountSession[] }) {
  const { timezone } = usePreferences();
  return (
    <div className="space-y-5">
      <Card title="Profile" icon={UserRound} description="Your name is shown in the app. Your email address identifies your account.">
        <div className="flex items-center gap-3">
          <UserAvatar user={account} className="size-10" />
          <div className="min-w-0">
            <div className="truncate font-medium">{account.email}</div>
            <div className="text-muted-foreground text-[12.5px]">
              {account.role === "ADMIN" ? "Administrator" : "Learner"} · member since {formatDate(account.createdAt, timezone)}
            </div>
          </div>
        </div>
        <NameForm initial={account.name ?? ""} />
      </Card>

      <Card title="Sign-in methods" icon={KeyRound} description="How you can sign in to this account.">
        <dl className="grid gap-2 text-[14px] sm:grid-cols-[160px_1fr]">
          <dt className="text-muted-foreground">Email address</dt>
          <dd>
            <EmailStatus verified={account.emailVerified} canSend={account.emailEnabled} />
          </dd>
          <dt className="text-muted-foreground">Email and password</dt>
          <dd>{account.hasPassword ? "Password set" : "No password yet"}</dd>
          <dt className="text-muted-foreground">Google</dt>
          <dd>
            {account.googleLinked
              ? `Linked (${account.email})`
              : account.googleEnabled
                ? "Not linked. Sign in with Google using this email to link it."
                : "Not linked"}
          </dd>
        </dl>
        <div className="border-t pt-4">
          <h3 className="mb-3 text-[14px] font-medium">{account.hasPassword ? "Change password" : "Set a password"}</h3>
          <PasswordForm hasPassword={account.hasPassword} />
        </div>
      </Card>

      <Card title="Open sessions" icon={Laptop} description="Devices where you are signed in. Sign out any you do not recognise.">
        <SessionsList sessions={sessions} timezone={timezone} />
      </Card>

      <Card title="AI access" icon={Bot}>
        <div className={cn("rounded-xl px-3.5 py-3 text-[13.5px]", account.aiAllowed ? "bg-success/10" : "bg-warning/10")}>
          {account.aiAllowed ? (
            <>
              <b>Granted</b>
              {account.role === "ADMIN" ? " — administrators always have AI access." : " — an administrator gave your account AI access."}
              {!account.aiEnabled && account.aiReason && (
                <div className="text-muted-foreground mt-0.5">Currently unavailable: {account.aiReason}</div>
              )}
            </>
          ) : (
            <>
              <b>Not granted</b> — {AI_NOT_ALLOWED_MESSAGE} Ask an administrator if you need it. Core learning works fully without AI.
            </>
          )}
        </div>
        {account.aiAllowed && (
          <p className="text-muted-foreground text-[13px]">
            You can turn AI features on or off for yourself in{" "}
            <Link href="/settings#ai" className="text-primary hover:underline">
              Settings
            </Link>
            .
          </p>
        )}
      </Card>

      <Card title="Delete account" icon={Trash2} description="Permanently remove this account and everything in it.">
        <DeleteAccount email={account.email} hasPassword={account.hasPassword} isAdmin={account.role === "ADMIN"} />
      </Card>
    </div>
  );
}
