import { readJson, route } from "@/server/http";
import { getProfile, updateProfile } from "@/server/settings/service";
import { profileSchema } from "@/lib/settings-schema";

export const GET = route(async () => getProfile());
export const PUT = route(async (req) => updateProfile(await readJson(req, profileSchema)));
