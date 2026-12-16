import { readJson, route } from "@/server/http";
import { getSettings, updateSettings } from "@/server/settings/service";
import { userSettingsPatchSchema } from "@/lib/settings-schema";
import { refreshAllProgress } from "@/server/progress/refresh";

export const GET = route(async (_req, _params, user) => getSettings(user.id));
export const PUT = route(async (req, _params, user) => {
  // Unknown keys are stripped by the schema, so system AI settings can never be set here.
  const body = await readJson(req, userSettingsPatchSchema);
  // Learning paths have their own endpoints (/api/roadmap/paths). The settings form sends the whole
  // object, so a stale tab must not overwrite paths edited elsewhere.
  const { learningPaths: _paths, activePathId: _active, ...patch } = body;
  const next = await updateSettings(user.id, patch);
  // Status/weak rules and desired retention feed the classification: reclassify this user's words now,
  // not only when each word is next reviewed.
  if (patch.classification !== undefined || patch.desiredRetention !== undefined) await refreshAllProgress(user.id);
  return next;
});
