"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { api, errorMessage } from "@/lib/client/api";

export function RoadmapCategoryControls({ categoryKey, priority, enabled }: { categoryKey: string; priority: number; enabled: boolean }) {
  const router = useRouter();
  const [p, setP] = useState(String(priority));
  const [on, setOn] = useState(enabled);
  const update = async (data: Record<string, unknown>) => {
    try {
      await api("/api/roadmap", { method: "PATCH", body: { key: categoryKey, ...data } });
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <div className="flex items-center gap-2">
      <Select
        value={p}
        onValueChange={(v) => {
          setP(v);
          void update({ priority: Number(v) });
        }}
      >
        <SelectTrigger size="sm" className="w-[118px]" aria-label="Priority">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {[5, 4, 3, 2, 1].map((n) => (
            <SelectItem key={n} value={String(n)}>
              Priority {n}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Switch
        checked={on}
        aria-label={on ? "Disable this category" : "Enable this category"}
        onCheckedChange={(v) => {
          setOn(v);
          void update({ enabled: v });
        }}
      />
    </div>
  );
}
