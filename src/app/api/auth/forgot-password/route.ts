import { z } from "zod";
import { linkOriginFor, requestPasswordReset } from "@/server/auth/email-links";
import { normalizeEmail } from "@/server/auth/email";
import { clientIp, reserveAttempts } from "@/server/auth/throttle";
import { emailEnabled } from "@/server/email/config";
import { AppError } from "@/server/errors";
import { publicRoute, readJson } from "@/server/http";

const bodySchema = z.object({ email: z.string().max(320) });

/**
 * Send a password reset link. Answers the same whether or not the address has an account; every
 * request counts towards the per-address and per-email limits, so nobody can flood an inbox.
 */
export const POST = publicRoute(async (req) => {
  const { email } = await readJson(req, bodySchema);
  if (!emailEnabled()) throw new AppError("EMAIL_DISABLED", "Email is not set up on this server.", 503);
  const normalized = normalizeEmail(email);
  await reserveAttempts([
    { kind: "RESET_IP", value: clientIp(req.headers) },
    { kind: "RESET_EMAIL", value: normalized },
  ]);
  await requestPasswordReset(normalized, linkOriginFor(req.headers, req.nextUrl));
  return { ok: true };
});
