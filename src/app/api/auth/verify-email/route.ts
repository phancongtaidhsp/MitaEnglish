import { z } from "zod";
import { confirmEmail } from "@/server/auth/email-links";
import { readJson, route } from "@/server/http";

const bodySchema = z.object({ token: z.string().max(256) });

/** Confirm the signed-in user's own email address with the link from the confirmation email. */
export const POST = route(async (req, _params, user) => {
  const { token } = await readJson(req, bodySchema);
  await confirmEmail(user.id, token);
  return { ok: true };
});
