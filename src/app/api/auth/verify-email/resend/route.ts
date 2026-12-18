import { linkOriginFor, sendVerificationEmail } from "@/server/auth/email-links";
import { emailEnabled } from "@/server/email/config";
import { AppError } from "@/server/errors";
import { route } from "@/server/http";

/** Send the signed-in user a new confirmation link (5 per address per hour, the sign-up email included). */
export const POST = route(async (req, _params, user) => {
  if (!emailEnabled()) throw new AppError("EMAIL_DISABLED", "Email is not set up on this server.", 503);
  const { alreadyVerified } = await sendVerificationEmail(user.id, linkOriginFor(req.headers, req.nextUrl));
  return { ok: true, alreadyVerified };
});
