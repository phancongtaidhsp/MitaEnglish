import { route } from "@/server/http";
import { getAiConfig } from "@/server/ai/config";
import { spentUsd } from "@/server/ai/runtime";

/** AI availability and spend. Never returns the API key. */
export const GET = route(async () => {
  const [config, spent] = await Promise.all([getAiConfig(), spentUsd()]);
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
