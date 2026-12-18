"use client";

import { ChevronsUpDown, Lock, LogOut, ShieldCheck, UserRound } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { api, errorMessage } from "@/lib/client/api";

/** What the app shell shows about the signed-in user. */
export interface ShellUser {
  name: string | null;
  email: string;
  image: string | null;
  isAdmin: boolean;
}

/** Up to two initials from the name, else the first letter of the email. */
export function initials(user: Pick<ShellUser, "name" | "email">): string {
  const words = (user.name ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return `${words[0]![0]}${words[words.length - 1]![0]}`.toUpperCase();
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (user.email[0] ?? "?").toUpperCase();
}

export function UserAvatar({ user, className }: { user: Pick<ShellUser, "name" | "email" | "image">; className?: string }) {
  return (
    <Avatar className={className}>
      {user.image && <AvatarImage src={user.image} alt="" referrerPolicy="no-referrer" />}
      <AvatarFallback className="bg-primary/12 text-primary text-[12px] font-semibold">{initials(user)}</AvatarFallback>
    </Avatar>
  );
}

async function signOut() {
  try {
    await api("/api/auth/logout", { method: "POST" });
  } catch (e) {
    // Sign-out always clears the cookie (even for an expired session); a failure is worth mentioning.
    toast.error(errorMessage(e));
  }
  // Full navigation so no page rendered for the old session stays in the client router cache.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign("/login");
}

/**
 * Account menu: name and avatar, links to Account and (admins) Admin, and Sign out.
 * `variant="sidebar"` shows the name next to the avatar unless `collapsed`; `"icon"` shows the avatar only.
 */
export function UserMenu({
  user,
  variant = "sidebar",
  collapsed = false,
}: {
  user: ShellUser;
  variant?: "sidebar" | "icon";
  collapsed?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const label = user.name || user.email;
  const compact = variant === "icon" || collapsed;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Account menu for ${label}`}
        className={cn(
          "hover:bg-sidebar-accent focus-visible:ring-ring flex items-center gap-2.5 rounded-lg text-left focus-visible:ring-2 focus-visible:outline-none",
          compact ? "p-1" : "w-full px-2 py-1.5",
        )}
      >
        <UserAvatar user={user} className="size-7" />
        {!compact && (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium">{label}</span>
              {user.name && <span className="text-sidebar-foreground/55 block truncate text-[11.5px]">{user.email}</span>}
            </span>
            <ChevronsUpDown className="text-sidebar-foreground/45 size-3.5 shrink-0" aria-hidden />
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align={variant === "icon" ? "end" : "start"} side={variant === "icon" ? "bottom" : "top"} className="w-56">
        <DropdownMenuLabel className="font-normal">
          <div className="truncate text-[13px] font-medium">{label}</div>
          {user.name && <div className="text-muted-foreground truncate text-[12px]">{user.email}</div>}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/account">
            <UserRound /> Account
          </Link>
        </DropdownMenuItem>
        {user.isAdmin && (
          <DropdownMenuItem asChild>
            <Link href="/admin">
              <ShieldCheck /> Admin
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild>
          <Link href="/privacy">
            <Lock /> Privacy
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={busy}
          onSelect={(e) => {
            e.preventDefault();
            setBusy(true);
            void signOut();
          }}
        >
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
