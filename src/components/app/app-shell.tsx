"use client";

import { Flame, Menu, PanelLeftClose, PanelLeftOpen, Sparkles } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Logo, LogoMark } from "./logo";
import { isActive, MAIN_NAV, MOBILE_PRIMARY, SECONDARY_NAV, type NavItem } from "./nav-items";
import { ReminderWatcher } from "./reminder-watcher";
import { ThemeToggle } from "./theme-toggle";
import { UserMenu, type ShellUser } from "./user-menu";

export type { ShellUser };

export interface ShellStats {
  due: number;
  weak: number;
  /** Grammar lessons to review or retry today. */
  grammar: number;
  streak: number;
  level: number | null;
  xpProgress: number | null;
}

const STORAGE_KEY = "vocabflow.sidebar.collapsed";
const subscribe = (cb: () => void) => {
  window.addEventListener("storage", cb);
  return () => window.removeEventListener("storage", cb);
};

function useCollapsed(): [boolean, (v: boolean) => void] {
  const stored = useSyncExternalStore(
    subscribe,
    () => localStorage.getItem(STORAGE_KEY) === "1",
    () => false,
  );
  const [local, setLocal] = useState<boolean | null>(null);
  const value = local ?? stored;
  return [
    value,
    (v: boolean) => {
      localStorage.setItem(STORAGE_KEY, v ? "1" : "0");
      setLocal(v);
    },
  ];
}

function Badge({ count, collapsed }: { count: number; collapsed: boolean }) {
  if (count <= 0) return null;
  const label = count > 99 ? "99+" : String(count);
  return collapsed ? (
    <span className="bg-primary absolute top-1 right-1 size-2 rounded-full" aria-label={`${label} pending`} />
  ) : (
    <span className="bg-primary/12 tabular text-primary ml-auto rounded-full px-1.5 py-0.5 text-[11px] font-semibold">{label}</span>
  );
}

function NavLink({
  item,
  collapsed,
  stats,
  onNavigate,
}: {
  item: NavItem;
  collapsed: boolean;
  stats: ShellStats;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const active = isActive(pathname, item);
  const count = item.badge ? stats[item.badge] : 0;
  const link = (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group text-sidebar-foreground/75 relative flex h-9 items-center gap-3 rounded-lg px-2.5 text-[13.5px] font-medium transition-colors",
        "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
        active && "bg-sidebar-accent text-sidebar-accent-foreground",
        collapsed && "justify-center px-0",
      )}
    >
      <item.icon
        className={cn("size-[17px] shrink-0", active ? "text-primary" : "text-sidebar-foreground/60 group-hover:text-sidebar-foreground")}
      />
      {!collapsed && <span className="truncate">{item.label}</span>}
      <Badge count={count} collapsed={collapsed} />
    </Link>
  );
  if (!collapsed) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">
        {item.label}
        {count > 0 ? ` · ${count}` : ""}
      </TooltipContent>
    </Tooltip>
  );
}

function SidebarBody({ collapsed, stats, onNavigate }: { collapsed: boolean; stats: ShellStats; onNavigate?: () => void }) {
  return (
    <>
      <nav aria-label="Main" className="flex flex-col gap-0.5">
        {MAIN_NAV.map((item) => (
          <NavLink key={item.href} item={item} collapsed={collapsed} stats={stats} onNavigate={onNavigate} />
        ))}
      </nav>
      <div
        className={cn(
          "text-sidebar-foreground/45 mt-5 mb-1.5 px-2.5 text-[11px] font-semibold tracking-wide uppercase",
          collapsed && "sr-only",
        )}
      >
        Shortcuts
      </div>
      <nav aria-label="Shortcuts" className="flex flex-col gap-0.5">
        {SECONDARY_NAV.map((item) => (
          <NavLink key={item.href} item={item} collapsed={collapsed} stats={stats} onNavigate={onNavigate} />
        ))}
      </nav>
    </>
  );
}

function StreakChip({ stats, collapsed }: { stats: ShellStats; collapsed: boolean }) {
  return (
    <div className={cn("flex items-center gap-2 rounded-lg px-2.5 py-2 text-[13px]", collapsed && "flex-col gap-1 px-0")}>
      <span className="tabular flex items-center gap-1 font-semibold" title="Current streak">
        <Flame className={cn("size-4", stats.streak > 0 ? "text-orange-500" : "text-sidebar-foreground/40")} aria-hidden />
        {stats.streak}
        {!collapsed && <span className="text-sidebar-foreground/60 font-normal">day{stats.streak === 1 ? "" : "s"}</span>}
      </span>
      {stats.level !== null && !collapsed && (
        <span className="text-sidebar-foreground/70 ml-auto flex items-center gap-1.5" title="Level">
          <Sparkles className="text-primary size-3.5" aria-hidden />
          Lv {stats.level}
          <span className="bg-sidebar-accent h-1.5 w-10 overflow-hidden rounded-full">
            <span className="bg-primary block h-full rounded-full" style={{ width: `${Math.round((stats.xpProgress ?? 0) * 100)}%` }} />
          </span>
        </span>
      )}
    </div>
  );
}

export function AppShell({ children, stats, user }: { children: React.ReactNode; stats: ShellStats; user: ShellUser }) {
  const [collapsed, setCollapsed] = useCollapsed();
  const [mobileOpen, setMobileOpen] = useState(false);
  const pathname = usePathname();
  // eslint-disable-next-line react-hooks/set-state-in-effect -- close the mobile menu after navigation
  useEffect(() => setMobileOpen(false), [pathname]);

  return (
    <div className="flex min-h-dvh">
      <a
        href="#main"
        className="bg-primary text-primary-foreground sr-only z-50 rounded-md px-3 py-2 focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      <aside
        className={cn(
          "border-sidebar-border bg-sidebar sticky top-0 hidden h-dvh shrink-0 flex-col border-r transition-[width] duration-200 md:flex",
          collapsed ? "w-[60px]" : "w-[236px]",
        )}
      >
        <div className={cn("flex h-14 items-center px-3", collapsed ? "justify-center" : "justify-between")}>
          <Link
            href="/"
            className="focus-visible:ring-ring rounded-md focus-visible:ring-2 focus-visible:outline-none"
            aria-label="VocabFlow home"
          >
            <Logo collapsed={collapsed} />
          </Link>
          {!collapsed && (
            <Button variant="ghost" size="icon-sm" onClick={() => setCollapsed(true)} aria-label="Collapse sidebar">
              <PanelLeftClose />
            </Button>
          )}
        </div>
        <div className="flex-1 scrollbar-none overflow-y-auto px-2.5 py-2">
          <SidebarBody collapsed={collapsed} stats={stats} />
        </div>
        <div className={cn("border-sidebar-border border-t p-2.5", collapsed && "flex flex-col items-center gap-1")}>
          <StreakChip stats={stats} collapsed={collapsed} />
          <div className={cn("flex items-center", collapsed ? "flex-col gap-1" : "gap-1")}>
            <div className={cn(!collapsed && "min-w-0 flex-1")}>
              <UserMenu user={user} collapsed={collapsed} />
            </div>
            <ThemeToggle />
            {collapsed && (
              <Button variant="ghost" size="icon-sm" onClick={() => setCollapsed(false)} aria-label="Expand sidebar">
                <PanelLeftOpen />
              </Button>
            )}
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="bg-background/85 sticky top-0 z-30 flex h-14 items-center justify-between border-b px-4 backdrop-blur md:hidden">
          <Link href="/" aria-label="VocabFlow home">
            <Logo />
          </Link>
          <div className="flex items-center gap-1">
            <span className="tabular mr-1 flex items-center gap-1 text-sm font-semibold">
              <Flame className={cn("size-4", stats.streak > 0 ? "text-orange-500" : "text-muted-foreground")} aria-hidden />
              <span className="sr-only">Streak</span>
              {stats.streak}
            </span>
            <ThemeToggle />
            <UserMenu user={user} variant="icon" />
          </div>
        </header>
        <main id="main" className="flex-1 pb-24 md:pb-0">
          {children}
        </main>
      </div>

      <nav
        aria-label="Mobile"
        className="bg-background/92 fixed inset-x-0 bottom-0 z-40 border-t pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        <div className="mx-auto grid max-w-md grid-cols-5">
          {MAIN_NAV.filter((i) => MOBILE_PRIMARY.includes(i.href)).map((item) => {
            const active = isActive(pathname, item);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium",
                  active ? "text-primary" : "text-muted-foreground",
                )}
              >
                <item.icon className="size-5" aria-hidden />
                {item.label.replace("Today's Learning", "Learn").replace("Vocabulary Library", "Library").replace("Dashboard", "Home")}
                {item.badge === "due" && stats.due > 0 && (
                  <span className="bg-primary absolute top-1.5 right-[calc(50%-16px)] size-2 rounded-full" />
                )}
              </Link>
            );
          })}
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <button className="text-muted-foreground flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium">
                <Menu className="size-5" aria-hidden />
                More
              </button>
            </SheetTrigger>
            <SheetContent side="bottom" className="max-h-[80dvh] rounded-t-2xl">
              <SheetHeader>
                <SheetTitle className="flex items-center gap-2">
                  <LogoMark className="size-6" /> Navigate
                </SheetTitle>
              </SheetHeader>
              <div className="overflow-y-auto px-4 pb-6">
                <SidebarBody collapsed={false} stats={stats} onNavigate={() => setMobileOpen(false)} />
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </nav>
      <ReminderWatcher />
    </div>
  );
}
