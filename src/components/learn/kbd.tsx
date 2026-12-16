import { cn } from "cn";

export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        "bg-muted text-muted-foreground inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border px-1 font-sans text-[10.5px] font-medium",
        className,
      )}
    >
      {children}
    </kbd>
  );
}
