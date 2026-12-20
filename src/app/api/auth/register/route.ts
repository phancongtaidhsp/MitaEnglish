import { NextResponse } from "next/server";
import { z } from "zod";
import { registerWithPassword } from "@/server/auth/accounts";
import { startUserSession } from "@/server/auth/cookies";
import { sendWelcomeVerification } from "@/server/auth/email-links";
import { clientIp, reserveAttempts } from "@/server/auth/throttle";
import { publicRoute, readJson } from "@/server/http";

// Shape only; `registerWithPassword` enforces the email and password rules (422).
const bodySchema = z.object({
  email: z.string().max(320),
  password: z.string().max(1024),
  name: z.string().max(200).optional(),
});

export const POST = publicRoute(async (req) => {
  const body = await readJson(req, bodySchema);
  // Every sign-up attempt from an IP counts, successful or not. Checked and counted in one locked
  // step (no parallel burst past the limit).
  await reserveAttempts([{ kind: "REGISTER_IP", value: clientIp(req.headers) }]);
  const { userId } = await registerWithPassword(body);
  const res = NextResponse.json({ ok: true }, { status: 201 });
  await startUserSession(res, req, userId);
  await sendWelcomeVerification(userId, req.headers, req.nextUrl);
  return res;
});
