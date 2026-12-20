"use client";

import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, api, errorMessage } from "@/lib/client/api";
import { GoogleButton, OrDivider, withNext } from "./google-button";

const PASSWORD_MIN = 10;
const PASSWORD_MAX = 128;

type Field = "name" | "email" | "password" | "confirm" | "setupCode";
type FieldErrors = Partial<Record<Field, string>>;

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="text-destructive text-[12.5px]">
      {message}
    </p>
  );
}

/** Map an API error onto the form's fields (422 validation details, duplicate email, wrong setup code). */
function apiFieldErrors(e: unknown): { fields: FieldErrors; general: string | null } {
  if (!(e instanceof ApiError)) return { fields: {}, general: errorMessage(e) };
  if (e.code === "INVALID_SETUP_CODE") return { fields: { setupCode: e.message }, general: null };
  if (e.status === 409) return { fields: { email: e.message }, general: null };
  if (e.code === "VALIDATION_ERROR" && Array.isArray(e.details)) {
    const fields: FieldErrors = {};
    for (const d of e.details as { path?: string; message?: string }[]) {
      const key = d.path === "email" || d.path === "password" || d.path === "name" ? d.path : null;
      if (key && d.message && !fields[key]) fields[key] = d.message;
    }
    if (Object.keys(fields).length > 0) return { fields, general: null };
  }
  return { fields: {}, general: e.message };
}

/**
 * Open sign-up: name, email, password (twice) and Google. The setup code field (claiming the first
 * administrator account) is shown only when `showSetupCode` is set: on `/register?setup=1` while
 * that account is unclaimed. Normal sign-up never shows it.
 */
export function RegisterForm({ googleEnabled, showSetupCode, next }: { googleEnabled: boolean; showSetupCode: boolean; next: string }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [setupCode, setSetupCode] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const validate = (): FieldErrors => {
    const out: FieldErrors = {};
    if (!email.trim()) out.email = "Enter your email address.";
    if (password.length < PASSWORD_MIN) out.password = `Password must be at least ${PASSWORD_MIN} characters.`;
    else if (password.length > PASSWORD_MAX) out.password = `Password must be at most ${PASSWORD_MAX} characters.`;
    if (confirm !== password) out.confirm = "Passwords do not match.";
    return out;
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setGeneral(null);
    const local = validate();
    setErrors(local);
    if (Object.keys(local).length > 0) return;
    setBusy(true);
    try {
      const code = showSetupCode ? setupCode.trim() : "";
      await api("/api/auth/register", {
        method: "POST",
        body: { email, password, ...(name.trim() ? { name } : {}), ...(code ? { setupCode: code } : {}) },
      });
      window.location.assign(next);
    } catch (err) {
      const mapped = apiFieldErrors(err);
      setErrors(mapped.fields);
      setGeneral(mapped.general);
      setBusy(false);
    }
  };

  const input = (field: Field) => ({
    "aria-invalid": errors[field] ? true : undefined,
    "aria-describedby": errors[field] ? `register-${field}-error` : undefined,
  });

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Create your account</h1>
        <p className="text-muted-foreground mt-1 text-[14px]">Your words, reviews and progress stay private to your account.</p>
      </div>
      {general && (
        <p role="alert" className="bg-destructive/10 text-destructive rounded-lg px-3 py-2 text-[13px]">
          {general}
        </p>
      )}
      {googleEnabled && (
        <>
          <GoogleButton next={next} setupCode={showSetupCode ? setupCode : undefined} onError={setGeneral} />
          <OrDivider />
        </>
      )}
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="register-name">Name</Label>
          <Input
            id="register-name"
            autoComplete="name"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            {...input("name")}
          />
          <FieldError id="register-name-error" message={errors.name} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="register-email">Email</Label>
          <Input
            id="register-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            {...input("email")}
          />
          <FieldError id="register-email-error" message={errors.email} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="register-password">Password</Label>
          <Input
            id="register-password"
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            {...input("password")}
          />
          {errors.password ? (
            <FieldError id="register-password-error" message={errors.password} />
          ) : (
            <p className="text-muted-foreground text-[12.5px]">At least {PASSWORD_MIN} characters.</p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="register-confirm">Confirm password</Label>
          <Input
            id="register-confirm"
            type="password"
            autoComplete="new-password"
            required
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            {...input("confirm")}
          />
          <FieldError id="register-confirm-error" message={errors.confirm} />
        </div>
        {showSetupCode && (
          <div className="space-y-1.5">
            <Label htmlFor="register-setupCode">Setup code (administrators only)</Label>
            <Input
              id="register-setupCode"
              autoComplete="off"
              spellCheck={false}
              maxLength={64}
              value={setupCode}
              onChange={(e) => setSetupCode(e.target.value)}
              {...input("setupCode")}
            />
            {errors.setupCode ? (
              <FieldError id="register-setupCode-error" message={errors.setupCode} />
            ) : (
              <p className="text-muted-foreground text-[12.5px]">
                Printed on the server console. Leave empty unless you are setting up this server.
              </p>
            )}
          </div>
        )}
        <Button type="submit" className="h-10 w-full" disabled={busy}>
          {busy && <Loader2 className="animate-spin" />} Create account
        </Button>
      </form>
      <p className="text-muted-foreground text-center text-[13.5px]">
        Already have an account?{" "}
        <Link href={withNext("/login", next)} className="text-primary font-medium hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}
