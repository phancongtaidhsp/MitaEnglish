import { NextResponse } from "next/server";
import { z } from "zod";
import { loginWithPassword } from "@/server/auth/accounts";
import { startUserSession } from "@/server/auth/cookies";
import { AppError } from "@/server/errors";
import { publicRoute, readJson } from "@/server/http";

const bodySchema = z.object({ email: z.string().max(320), password: z.string().max(1024) });

export const POST = publicRoute(async (req) => {
  const body = await readJson(req, bodySchema);
  const userId = await loginWithPassword(body.email, body.password);
  // One message for unknown email, wrong password and disabled account.
  if (!userId) throw new AppError("UNAUTHORIZED", "Email or password is incorrect.", 401);
  const res = NextResponse.json({ ok: true });
  await startUserSession(res, req, userId);
  return res;
});
