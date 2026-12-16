import { readJson, route } from "@/server/http";
import { getSettings, updateSettings } from "@/server/settings/service";
import { appSettingsSchema } from "@/lib/settings-schema";
import { refreshAllProgress } from "@/server/progress/refresh";

export const GET = route(async () => getSettings());
export const PUT = route(async (req) => {
  const body = await readJson(req, appSettingsSchema.partial());
  // Learning paths have their own endpoints (/api/roadmap/paths). The settings form sends the whole
  // object, so a stale tab must not overwrite paths edited elsewhere.
  const { learningPaths: _paths, activePathId: _active, ...patch } = body;
  const next = await updateSettings(patch);
  // Status/weak rules and desired retention feed the classification: reclassify existing words now,
  // not only when each word is next reviewed.
  if (patch.classification !== undefined || patch.desiredRetention !== undefined) await refreshAllProgress();
  return next;
});
