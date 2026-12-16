import { cn } from "cn";

/** VocabFlow mark: a rounded tile with a flowing "V" stroke. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn("size-7 shrink-0", className)}>
      <rect width="32" height="32" rx="9" className="fill-primary" />
      <path
        d="M8.5 10.5c2.2 0 3.4 1.2 4.3 3.6l2.4 6.6c.3.8 1.4.8 1.7 0l2.6-7.2c.8-2.1 2-3 4-3"
        fill="none"
        className="stroke-primary-foreground"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="23.6" cy="10.5" r="1.7" className="fill-primary-foreground" opacity="0.75" />
    </svg>
  );
}

export function Logo({ collapsed = false }: { collapsed?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark />
      {!collapsed && <span className="text-[15px] font-semibold tracking-tight">VocabFlow</span>}
    </span>
  );
}
