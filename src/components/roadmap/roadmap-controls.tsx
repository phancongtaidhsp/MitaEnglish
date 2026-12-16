"use client";

import { Crosshair, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { api, errorMessage } from "@/lib/client/api";

const TARGET_MIN = 1;
const TARGET_MAX = 10000;

function TargetEditor({
  categoryName,
  target,
  onSave,
}: {
  categoryName: string;
  target: number;
  onSave: (value: number) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(String(target));
  const [busy, setBusy] = useState(false);
  const inputId = useId();
  const n = Number(value);
  const valid = Number.isInteger(n) && n >= TARGET_MIN && n <= TARGET_MAX;
  const save = async () => {
    if (!valid) return;
    setBusy(true);
    const ok = await onSave(n);
    setBusy(false);
    if (ok) setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setValue(String(target));
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" aria-label={`Edit target for ${categoryName}`} title="Edit target">
          <Crosshair /> <span className="tabular">{target}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64">
        <form
          className="space-y-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label className="block text-[13px] font-medium" htmlFor={inputId}>
            Target entries for {categoryName}
          </label>
          <Input
            id={inputId}
            type="number"
            inputMode="numeric"
            min={TARGET_MIN}
            max={TARGET_MAX}
            step={1}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            aria-invalid={!valid}
          />
          <p className="text-muted-foreground text-[12px]">
            {valid ? "Used for progress bars and to balance recommendations." : `Enter a whole number from ${TARGET_MIN} to ${TARGET_MAX}.`}
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={!valid || busy || n === target}>
              {busy && <Loader2 className="animate-spin" />} Save
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

export function RoadmapCategoryControls({
  categoryKey,
  categoryName,
  priority,
  enabled,
  target,
}: {
  categoryKey: string;
  categoryName: string;
  priority: number;
  enabled: boolean;
  target: number;
}) {
  const router = useRouter();
  const [p, setP] = useState(String(priority));
  const [on, setOn] = useState(enabled);
  const update = async (data: Record<string, unknown>) => {
    try {
      await api("/api/roadmap", { method: "PATCH", body: { key: categoryKey, ...data } });
      router.refresh();
      return true;
    } catch (e) {
      toast.error(errorMessage(e));
      return false;
    }
  };
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <TargetEditor
        categoryName={categoryName}
        target={target}
        onSave={async (v) => {
          const ok = await update({ target: v });
          if (ok) toast.success(`Target for ${categoryName} set to ${v}`);
          return ok;
        }}
      />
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
