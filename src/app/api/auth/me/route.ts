import { z } from "zod";
import { renameUser } from "@/server/auth/accounts";
import { googleConfigured } from "@/server/auth/google";
import { isLegacyOwnerUnclaimed } from "@/server/auth/setup-code";
import { toPublicUser, type MeResponse } from "@/server/auth/types";
import { emailEnabled } from "@/server/email/config";
import { publicRoute, readJson, route } from "@/server/http";

export const GET = publicRoute(async (_req, _params, user): Promise<MeResponse> => ({
  user: user ? toPublicUser(user) : null,
  googleEnabled: googleConfigured(),
  setupPending: await isLegacyOwnerUnclaimed(),
  emailEnabled: emailEnabled(),
}));

const patchSchema = z.object({ name: z.string().max(200) });

export const PATCH = route(async (req, _params, user) => {
  const { name } = await readJson(req, patchSchema);
  await renameUser(user.id, name);
  return { user: { ...toPublicUser(user), name: name.trim() } };
});
