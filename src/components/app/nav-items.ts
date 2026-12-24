import {
  BarChart3,
  BookOpenText,
  Bot,
  Dumbbell,
  FileInput,
  Flame,
  Layers,
  LayoutDashboard,
  Library,
  Map,
  Settings,
  SpellCheck,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Matching path prefixes for the active state. */
  match: string[];
  badge?: "due" | "weak" | "grammar";
}

export const MAIN_NAV: NavItem[] = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard, match: ["/"] },
  { href: "/learn", label: "Today's Learning", icon: BookOpenText, match: ["/learn"] },
  { href: "/review", label: "Review", icon: Layers, match: ["/review"], badge: "due" },
  { href: "/grammar", label: "Grammar", icon: SpellCheck, match: ["/grammar"], badge: "grammar" },
  { href: "/practice", label: "Practice", icon: Dumbbell, match: ["/practice"] },
  { href: "/library", label: "Vocabulary Library", icon: Library, match: ["/library"] },
  { href: "/tutor", label: "AI Tutor", icon: Bot, match: ["/tutor"] },
  { href: "/roadmap", label: "Learning Roadmap", icon: Map, match: ["/roadmap"] },
  { href: "/stats", label: "Statistics", icon: BarChart3, match: ["/stats"] },
  { href: "/settings", label: "Settings", icon: Settings, match: ["/settings"] },
];

export const SECONDARY_NAV: NavItem[] = [
  { href: "/weak", label: "Weak words", icon: Flame, match: ["/weak"], badge: "weak" },
  { href: "/import", label: "Smart import", icon: FileInput, match: ["/import"] },
];

export const MOBILE_PRIMARY = ["/", "/learn", "/review", "/library"];

export function isActive(pathname: string, item: NavItem): boolean {
  return item.match.some((m) => (m === "/" ? pathname === "/" : pathname === m || pathname.startsWith(`${m}/`)));
}
