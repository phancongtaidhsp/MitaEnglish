"use client";

import { Check, ChevronLeft, ChevronRight, Copy, KeyRound, Loader2, Search, Trash2, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/common/page";
import { usePreferences } from "@/components/preferences";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, errorMessage } from "@/lib/client/api";
import { formatDate, formatDateTime } from "@/lib/format";

export interface AdminUser {
  id: string;
  email: string;
  name: string | null;
  role: "USER" | "ADMIN";
  aiAccess: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  disabled: boolean;
  hasPassword: boolean;
  hasGoogle: boolean;
  emailVerified: boolean;
}

export interface AdminUserPage {
  users: AdminUser[];
  total: number;
  page: number;
  pageSize: number;
}

type Patch = Partial<Pick<AdminUser, "role" | "aiAccess" | "disabled">>;

function TemporaryPasswordDialog({ value, onClose }: { value: { email: string; password: string } | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Dialog
      open={value !== null}
      onOpenChange={(open) => {
        if (!open) {
          setCopied(false);
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Temporary password</DialogTitle>
          <DialogDescription>
            Give this password to {value?.email} privately. It is shown only once. They were signed out everywhere and can change it on
            their Account page.
          </DialogDescription>
        </DialogHeader>
        <div className="bg-muted flex items-center justify-between gap-3 rounded-lg px-3 py-2.5">
          <code className="font-mono text-[15px] tracking-wide break-all select-all" data-testid="temporary-password">
            {value?.password}
          </code>
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              if (!value) return;
              try {
                await navigator.clipboard.writeText(value.password);
                setCopied(true);
              } catch {
                toast.error("Could not copy. Select the password and copy it manually.");
              }
            }}
          >
            {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy"}
          </Button>
        </div>
        <DialogFooter>
          <Button
            onClick={() => {
              setCopied(false);
              onClose();
            }}
          >
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TableSkeleton() {
  return (
    <div className="space-y-2" aria-busy="true" aria-label="Loading users">
      {Array.from({ length: 5 }, (_, i) => (
        <Skeleton key={i} className="h-11 w-full" />
      ))}
    </div>
  );
}

/**
 * Users table for administrators: search, pagination, AI access, active/disabled, role and
 * password reset. Errors from the server (e.g. 409 for the last administrator) are shown on the row.
 */
export function UsersTable({ initial, currentUserId }: { initial: AdminUserPage; currentUserId: string }) {
  const { timezone } = usePreferences();
  const [data, setData] = useState<AdminUserPage>(initial);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(initial.page);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState<AdminUser | null>(null);
  const [tempPassword, setTempPassword] = useState<{ email: string; password: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<AdminUser | null>(null);
  const [deleteTyped, setDeleteTyped] = useState("");
  const firstLoad = useRef(true);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    // The server rendered page 1 without a search already.
    if (firstLoad.current) {
      firstLoad.current = false;
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const params = new URLSearchParams({ page: String(page) });
        if (query.trim()) params.set("q", query.trim());
        setData(await api<AdminUserPage>(`/api/admin/users?${params}`, { signal: controller.signal }));
      } catch (e) {
        if (!controller.signal.aborted) setLoadError(errorMessage(e));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, page, reloadKey]);

  const update = async (user: AdminUser, patch: Patch) => {
    setPending(user.id);
    setRowErrors(({ [user.id]: _removed, ...rest }) => rest);
    try {
      const row = await api<AdminUser>(`/api/admin/users/${encodeURIComponent(user.id)}`, { method: "PATCH", body: patch });
      if (user.id === currentUserId && (row.role !== "ADMIN" || row.disabled)) {
        // You removed your own admin rights (or disabled yourself): reload the app for the new role.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign("/");
        return;
      }
      setData((d) => ({ ...d, users: d.users.map((u) => (u.id === row.id ? row : u)) }));
    } catch (e) {
      setRowErrors((errs) => ({ ...errs, [user.id]: errorMessage(e) }));
    } finally {
      setPending(null);
    }
  };

  const resetPassword = async (user: AdminUser) => {
    setPending(user.id);
    setRowErrors(({ [user.id]: _removed, ...rest }) => rest);
    try {
      const { temporaryPassword } = await api<{ temporaryPassword: string }>(`/api/admin/users/${encodeURIComponent(user.id)}/password`, {
        method: "POST",
        body: {},
      });
      setTempPassword({ email: user.email, password: temporaryPassword });
      setData((d) => ({ ...d, users: d.users.map((u) => (u.id === user.id ? { ...u, hasPassword: true } : u)) }));
    } catch (e) {
      setRowErrors((errs) => ({ ...errs, [user.id]: errorMessage(e) }));
    } finally {
      setPending(null);
    }
  };

  const deleteUser = async (user: AdminUser) => {
    setPending(user.id);
    setRowErrors(({ [user.id]: _removed, ...rest }) => rest);
    try {
      await api(`/api/admin/users/${encodeURIComponent(user.id)}`, { method: "DELETE" });
      setData((d) => ({ ...d, total: Math.max(0, d.total - 1), users: d.users.filter((u) => u.id !== user.id) }));
    } catch (e) {
      setRowErrors((errs) => ({ ...errs, [user.id]: errorMessage(e) }));
    } finally {
      setPending(null);
    }
  };

  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative sm:w-80">
          <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" aria-hidden />
          <Input
            aria-label="Search users"
            placeholder="Search by email or name"
            className="pl-9"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
          />
        </div>
        <div className="text-muted-foreground flex items-center gap-2 text-[13px]">
          {loading && <Loader2 className="size-4 animate-spin" aria-label="Loading" />}
          {data.total} user{data.total === 1 ? "" : "s"}
        </div>
      </div>

      {loadError ? (
        <div
          role="alert"
          className="bg-destructive/10 text-destructive flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-[13px]"
        >
          {loadError}
          <Button size="sm" variant="outline" onClick={() => setReloadKey((k) => k + 1)}>
            Try again
          </Button>
        </div>
      ) : loading && data.users.length === 0 ? (
        <TableSkeleton />
      ) : data.users.length === 0 ? (
        <EmptyState
          icon={Users}
          title={query.trim() ? "No users match this search" : "No users yet"}
          description="Users appear here after they sign up."
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>User</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>AI access</TableHead>
              <TableHead>Active</TableHead>
              <TableHead>Created</TableHead>
              <TableHead>Last sign-in</TableHead>
              <TableHead className="text-right">Password</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.users.map((u) => {
              const busy = pending === u.id;
              const label = u.name || u.email;
              return (
                <TableRow key={u.id} data-testid={`user-row-${u.email}`} className={u.disabled ? "opacity-70" : undefined}>
                  <TableCell className="max-w-[260px]">
                    <div className="truncate font-medium">
                      {label}
                      {u.id === currentUserId && <span className="text-muted-foreground font-normal"> (you)</span>}
                    </div>
                    {u.name && <div className="text-muted-foreground truncate text-[12.5px]">{u.email}</div>}
                    <div className="mt-1 flex gap-1">
                      {u.hasPassword && <Badge variant="outline">Password</Badge>}
                      {u.hasGoogle && <Badge variant="outline">Google</Badge>}
                      {!u.emailVerified && <Badge variant="secondary">Email not confirmed</Badge>}
                      {u.disabled && <Badge variant="destructive">Disabled</Badge>}
                    </div>
                    {rowErrors[u.id] && (
                      <p role="alert" className="text-destructive mt-1 text-[12.5px] whitespace-normal">
                        {rowErrors[u.id]}
                      </p>
                    )}
                  </TableCell>
                  <TableCell>
                    <Select value={u.role} disabled={busy} onValueChange={(v) => update(u, { role: v as AdminUser["role"] })}>
                      <SelectTrigger size="sm" className="w-[104px]" aria-label={`Role of ${label}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="USER">User</SelectItem>
                        <SelectItem value="ADMIN">Admin</SelectItem>
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Switch
                        checked={u.role === "ADMIN" || u.aiAccess}
                        disabled={busy || u.role === "ADMIN"}
                        onCheckedChange={(v) => update(u, { aiAccess: v })}
                        aria-label={`AI access for ${label}`}
                      />
                      {u.role === "ADMIN" && <span className="text-muted-foreground text-[12px]">always</span>}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Switch
                      checked={!u.disabled}
                      disabled={busy}
                      onCheckedChange={(v) => update(u, { disabled: !v })}
                      aria-label={`${label} is active`}
                    />
                  </TableCell>
                  <TableCell className="tabular text-[13px]">{formatDate(u.createdAt, timezone)}</TableCell>
                  <TableCell className="tabular text-[13px]">{u.lastLoginAt ? formatDateTime(u.lastLoginAt, timezone) : "Never"}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirmReset(u)}>
                        {busy ? <Loader2 className="animate-spin" /> : <KeyRound />} Reset password
                      </Button>
                      {u.id !== currentUserId && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-destructive"
                          disabled={busy}
                          onClick={() => {
                            setDeleteTyped("");
                            setConfirmDelete(u);
                          }}
                          aria-label={`Delete ${label}`}
                        >
                          <Trash2 /> Delete
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}

      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-[13px]">
          <Button size="sm" variant="outline" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
            <ChevronLeft /> Previous
          </Button>
          <span className="text-muted-foreground tabular">
            Page {data.page} of {pages}
          </span>
          <Button size="sm" variant="outline" disabled={page >= pages || loading} onClick={() => setPage((p) => p + 1)}>
            Next <ChevronRight />
          </Button>
        </div>
      )}

      <AlertDialog open={confirmReset !== null} onOpenChange={(open) => !open && setConfirmReset(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset the password of {confirmReset?.email}?</AlertDialogTitle>
            <AlertDialogDescription>
              Their current password stops working and they are signed out on every device. You will see a temporary password once.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const user = confirmReset;
                setConfirmReset(null);
                if (user) void resetPassword(user);
              }}
            >
              Reset password
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={confirmDelete !== null} onOpenChange={(open) => !open && setConfirmDelete(null)}>
        <DialogContent>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const user = confirmDelete;
              if (!user || deleteTyped.trim().toLowerCase() !== user.email) return;
              setConfirmDelete(null);
              void deleteUser(user);
            }}
          >
            <DialogHeader>
              <DialogTitle>Delete {confirmDelete?.email}?</DialogTitle>
              <DialogDescription>
                The account and everything in it (words, reviews, progress, settings, conversations, backups) are deleted right away and
                permanently. Type the email address to confirm.
              </DialogDescription>
            </DialogHeader>
            <div className="my-4 space-y-1.5">
              <Label htmlFor="admin-delete-confirm">Email address</Label>
              <Input id="admin-delete-confirm" autoComplete="off" value={deleteTyped} onChange={(e) => setDeleteTyped(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setConfirmDelete(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" disabled={deleteTyped.trim().toLowerCase() !== confirmDelete?.email}>
                <Trash2 /> Delete permanently
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <TemporaryPasswordDialog
        value={tempPassword}
        onClose={() => {
          const self = tempPassword !== null && data.users.some((u) => u.id === currentUserId && u.email === tempPassword.email);
          setTempPassword(null);
          // Resetting your own password signed you out as well.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          if (self) window.location.assign("/login");
        }}
      />
    </div>
  );
}
