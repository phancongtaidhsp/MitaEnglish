import { route } from "@/server/http";
import { getAiConfig } from "@/server/ai/config";
import { spentUsd } from "@/server/ai/runtime";
import { canUseAi } from "@/server/auth/current-user";

/**
 * AI availability for the signed-in user (access, own switch, server setup). Server details
 * (provider, model, base URL, budgets, system-wide spend) are for admins only. Never returns the API key.
 */
export const GET = route(async (_req, _params, user) => {
  const config = await getAiConfig(user);
  const own = { enabled: config.enabled, reason: config.reason, canUseAi: canUseAi(user) };
  if (user.role !== "ADMIN") return own;
  const spent = await spentUsd();
  return {
    ...own,
    provider: config.provider,
    model: config.model || null,
    baseUrl: config.baseUrl,
    hasKey: config.hasKey,
    pricingConfigured: config.inputPricePerMTok !== null && config.outputPricePerMTok !== null,
    dailyBudgetUsd: config.dailyBudgetUsd,
    monthlyBudgetUsd: config.monthlyBudgetUsd,
    spentToday: spent.today,
    spentMonth: spent.month,
  };
});
