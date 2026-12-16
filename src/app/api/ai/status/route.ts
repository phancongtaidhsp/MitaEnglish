import { route } from "@/server/http";
import { getAiConfig } from "@/server/ai/config";
import { spentUsd } from "@/server/ai/runtime";

/** AI availability for the signed-in user (access, own switch, server setup) and system-wide spend. Never returns the API key. */
export const GET = route(async (_req, _params, user) => {
  const [config, spent] = await Promise.all([getAiConfig(user), spentUsd()]);
  return {
    enabled: config.enabled,
    reason: config.reason,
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
