import { readJson, route } from "@/server/http";
import { getProfile, updateProfile } from "@/server/settings/service";
import { profileSchema } from "@/lib/settings-schema";

export const GET = route(async (_req, _params, user) => getProfile(user.id));
export const PUT = route(async (req, _params, user) => updateProfile(user.id, await readJson(req, profileSchema)));
