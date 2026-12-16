"use client";

import { Flame, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStartSession } from "@/components/learn/start-session";

export function WeakPracticeButton({
  ids,
  label = "Practise all weak words",
  size = "default",
}: {
  ids?: string[];
  label?: string;
  size?: "default" | "sm";
}) {
  const { start, busy } = useStartSession();
  return (
    <Button size={size} variant={ids ? "default" : "default"} disabled={busy} onClick={() => start({ type: "WEAK", vocabularyIds: ids })}>
      {busy ? <Loader2 className="animate-spin" /> : <Flame />} {label}
    </Button>
  );
}
