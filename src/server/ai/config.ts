import { canUseAi } from "@/server/auth/current-user";
import type { Actor } from "@/server/auth/types";
import { getSettings } from "@/server/settings/service";
import { getSystemSettings } from "@/server/settings/system";
import { AI_NOT_ALLOWED_MESSAGE } from "@/lib/ai-access";

export interface AiConfig {
  enabled: boolean;
  /** Why AI is unavailable, when it is. */
  reason: string | null;
  provider: "openai" | "mock";
  model: string;
  baseUrl: string;
  hasKey: boolean;
  inputPricePerMTok: number | null;
  outputPricePerMTok: number | null;
  dailyBudgetUsd: number | null;
  monthlyBudgetUsd: number | null;
  maxOutputTokens: number;
  timeoutMs: number;
}

const numberFromEnv = (v: string | undefined) => {
  if (v === undefined || v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/**
 * Resolve AI configuration. Secrets come only from server-side environment
 * variables; non-secret options can be overridden in Settings.
 * Without `actor` this is the system view; with one, `enabled` also needs the user's AI access and
 * their own `aiEnabled` switch.
 * `AI_PROVIDER=mock` (tests only) uses deterministic fixtures and never calls the network.
 */
export async function getAiConfig(actor?: Actor): Promise<AiConfig> {
  const settings = await getSystemSettings();
  const provider = process.env.AI_PROVIDER === "mock" ? "mock" : "openai";
  const apiKey = process.env.OPENAI_API_KEY?.trim() ?? "";
  const model = (settings.aiModel || process.env.OPENAI_MODEL || "").trim() || (provider === "mock" ? "mock-model" : "");
  const baseUrl = (settings.aiBaseUrl || process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
  const hasKey = provider === "mock" || apiKey.length > 0;

  let reason: string | null = null;
  if (actor && !canUseAi(actor)) reason = AI_NOT_ALLOWED_MESSAGE;
  else if (actor && !(await getSettings(actor.id)).aiEnabled) reason = "AI features are turned off in Settings.";
  else if (!hasKey) reason = "No OPENAI_API_KEY is configured on the server.";
  else if (!model) reason = "No AI model is configured (set OPENAI_MODEL, or an administrator chooses one on the Admin page).";

  return {
    enabled: reason === null,
    reason,
    provider,
    model,
    baseUrl,
    hasKey,
    inputPricePerMTok: settings.aiInputPricePerMTok,
    outputPricePerMTok: settings.aiOutputPricePerMTok,
    dailyBudgetUsd: settings.aiDailyBudgetUsd ?? numberFromEnv(process.env.AI_DAILY_BUDGET_USD),
    monthlyBudgetUsd: settings.aiMonthlyBudgetUsd ?? numberFromEnv(process.env.AI_MONTHLY_BUDGET_USD),
    maxOutputTokens: settings.aiMaxOutputTokens,
    timeoutMs: settings.aiTimeoutSeconds * 1000,
  };
}

/** Never expose the key itself; only whether one is configured. */
export function apiKey(): string {
  return process.env.OPENAI_API_KEY?.trim() ?? "";
}
