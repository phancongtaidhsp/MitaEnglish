import { adminRoute, readJson } from "@/server/http";
import { getSystemSettings, updateSystemSettings } from "@/server/settings/system";
import { systemSettingsPatchSchema } from "@/lib/settings-schema";

/** System-wide AI settings (provider, model, prices, budgets, limits): administrators only. */
export const GET = adminRoute(async () => getSystemSettings());
export const PUT = adminRoute(async (req) => updateSystemSettings(await readJson(req, systemSettingsPatchSchema)));
