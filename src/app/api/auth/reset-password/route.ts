import { z } from "zod";
import { checkResetToken, resetPassword } from "@/server/auth/email-links";
import { publicRoute, readJson } from "@/server/http";

// Shape only; `resetPassword` enforces the 10–128 rule (422) and checks the link (400 INVALID_LINK).
const bodySchema = z.object({ token: z.string().max(256), password: z.string().max(1024).optional() });

/** With only `token`: check that the link still works. With `password`: set it and sign out everywhere. */
export const POST = publicRoute(async (req) => {
  const { token, password } = await readJson(req, bodySchema);
  if (password === undefined) await checkResetToken(token);
  else await resetPassword(token, password);
  return { ok: true };
});
