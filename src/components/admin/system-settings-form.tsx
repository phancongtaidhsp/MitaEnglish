"use client";

import { Loader2, Save, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, errorMessage } from "@/lib/client/api";
import type { SystemSettings } from "@/lib/settings-schema";

export interface SystemAiStatus {
  /** The server can call AI at all (key and model configured); per-user access is separate. */
  ready: boolean;
  reason: string | null;
  provider: string;
  hasKey: boolean;
  envModel: string;
  envBaseUrl: string;
  effectiveModel: string;
  effectiveBaseUrl: string;
  dailyBudgetUsd: number | null;
  monthlyBudgetUsd: number | null;
  spentToday: number;
  spentMonth: number;
}

function Row({ label, hint, htmlFor, children }: { label: string; hint?: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <Label htmlFor={htmlFor} className="text-[14px]">
          {label}
        </Label>
        {hint && <p className="text-muted-foreground mt-0.5 text-[12.5px]">{hint}</p>}
      </div>
      <div className="shrink-0 sm:w-64">{children}</div>
    </div>
  );
}

function NumberInput({
  id,
  value,
  onChange,
  min,
  max,
  step = 1,
}: {
  id: string;
  value: number | null;
  onChange: (v: number | null) => void;
  min: number;
  max: number;
  step?: number;
}) {
  return (
    <Input
      id={id}
      type="number"
      min={min}
      max={max}
      step={step}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
      className="tabular"
    />
  );
}

/**
 * System-wide AI settings (administrators only): model, base URL, token prices, budgets and limits.
 * The API key itself is only read from the server environment.
 */
export function SystemSettingsForm({ initial, status }: { initial: SystemSettings; status: SystemAiStatus }) {
  const router = useRouter();
  const [s, setS] = useState<SystemSettings>(initial);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const set = <K extends keyof SystemSettings>(k: K, v: SystemSettings[K]) => setS((cur) => ({ ...cur, [k]: v }));

  const save = async () => {
    setSaving(true);
    try {
      setS(await api<SystemSettings>("/api/admin/settings", { method: "PUT", body: s }));
      toast.success("AI settings saved");
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="bg-card rounded-2xl border">
      <div className="border-b px-5 py-4">
        <h2 className="font-semibold">AI provider & budget</h2>
        <p className="text-muted-foreground mt-0.5 text-[13px]">
          OpenAI-compatible API, shared by every user with AI access. The key lives only in the server&apos;s .env (OPENAI_API_KEY) and is
          never sent to the browser, logged or backed up.
        </p>
      </div>
      <div className="space-y-4 px-5 py-4">
        <div className={cn("rounded-xl px-3.5 py-3 text-[13px]", status.ready ? "bg-success/10" : "bg-warning/10")}>
          <b>{status.ready ? "AI is configured" : "AI is not configured"}</b> —{" "}
          {status.ready
            ? `${status.provider === "mock" ? "mock provider (tests)" : status.effectiveBaseUrl} · ${status.effectiveModel}`
            : status.reason}
          <div className="text-muted-foreground mt-0.5">API key configured: {status.hasKey ? "yes" : "no"}.</div>
        </div>
        <Row label="Provider" htmlFor="sys-provider">
          <Input id="sys-provider" value="OpenAI-compatible" readOnly />
        </Row>
        <Row
          label="Model"
          htmlFor="sys-model"
          hint={status.envModel ? `Environment: ${status.envModel}` : "Set OPENAI_MODEL or enter a model id"}
        >
          <Input
            id="sys-model"
            value={s.aiModel}
            onChange={(e) => set("aiModel", e.target.value)}
            placeholder={status.envModel || "model id"}
          />
        </Row>
        <Row label="API base URL" htmlFor="sys-base-url" hint="Leave empty for the default or OPENAI_BASE_URL">
          <Input
            id="sys-base-url"
            value={s.aiBaseUrl}
            onChange={(e) => set("aiBaseUrl", e.target.value)}
            placeholder={status.envBaseUrl || "https://api.openai.com/v1"}
          />
        </Row>
        <Row
          label="Price per 1M input tokens (USD)"
          htmlFor="sys-input-price"
          hint="From your provider's pricing page. Needed for cost estimates and budgets."
        >
          <NumberInput
            id="sys-input-price"
            value={s.aiInputPricePerMTok}
            min={0}
            max={1000}
            step={0.01}
            onChange={(v) => set("aiInputPricePerMTok", v)}
          />
        </Row>
        <Row label="Price per 1M output tokens (USD)" htmlFor="sys-output-price">
          <NumberInput
            id="sys-output-price"
            value={s.aiOutputPricePerMTok}
            min={0}
            max={1000}
            step={0.01}
            onChange={(v) => set("aiOutputPricePerMTok", v)}
          />
        </Row>
        <Row
          label="Daily budget (USD)"
          htmlFor="sys-daily-budget"
          hint={`Spent today (all users): $${status.spentToday.toFixed(4)}${status.dailyBudgetUsd !== null ? ` of $${status.dailyBudgetUsd}` : ""}`}
        >
          <NumberInput
            id="sys-daily-budget"
            value={s.aiDailyBudgetUsd}
            min={0}
            max={1000}
            step={0.1}
            onChange={(v) => set("aiDailyBudgetUsd", v)}
          />
        </Row>
        <Row
          label="Monthly budget (USD)"
          htmlFor="sys-monthly-budget"
          hint={`Spent this month (all users): $${status.spentMonth.toFixed(4)}${status.monthlyBudgetUsd !== null ? ` of $${status.monthlyBudgetUsd}` : ""}`}
        >
          <NumberInput
            id="sys-monthly-budget"
            value={s.aiMonthlyBudgetUsd}
            min={0}
            max={10000}
            step={0.5}
            onChange={(v) => set("aiMonthlyBudgetUsd", v)}
          />
        </Row>
        {(s.aiInputPricePerMTok === null || s.aiOutputPricePerMTok === null) && (
          <p className="bg-warning/10 text-warning rounded-lg px-3 py-2 text-[12.5px]">
            Token prices are not set, so costs cannot be estimated and dollar budgets cannot be enforced.
          </p>
        )}
        <Row label="Max output tokens per request" htmlFor="sys-max-tokens">
          <NumberInput
            id="sys-max-tokens"
            value={s.aiMaxOutputTokens}
            min={256}
            max={32000}
            onChange={(v) => set("aiMaxOutputTokens", v ?? 4000)}
          />
        </Row>
        <Row label="Request timeout (seconds)" htmlFor="sys-timeout">
          <NumberInput id="sys-timeout" value={s.aiTimeoutSeconds} min={5} max={300} onChange={(v) => set("aiTimeoutSeconds", v ?? 90)} />
        </Row>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t px-5 py-3">
        <Button
          size="sm"
          variant="outline"
          disabled={clearing}
          onClick={async () => {
            setClearing(true);
            try {
              const r = await api<{ count: number }>("/api/ai/cache", { method: "DELETE" });
              toast.success(`Cleared ${r.count} cached AI responses`);
            } catch (e) {
              toast.error(errorMessage(e));
            } finally {
              setClearing(false);
            }
          }}
        >
          {clearing ? <Loader2 className="animate-spin" /> : <Trash2 />} Clear AI response cache
        </Button>
        <Button onClick={save} disabled={saving}>
          {saving ? <Loader2 className="animate-spin" /> : <Save />} Save
        </Button>
      </div>
    </section>
  );
}
