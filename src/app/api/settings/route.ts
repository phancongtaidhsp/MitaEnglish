import { readJson, route } from "@/server/http";
import { getSettings, updateSettings } from "@/server/settings/service";
import { appSettingsSchema } from "@/lib/settings-schema";

export const GET = route(async () => getSettings());
export const PUT = route(async (req) => updateSettings(await readJson(req, appSettingsSchema.partial())));
