import { NextResponse } from "next/server";
import { z } from "zod";
import { registerWithPassword } from "@/server/auth/accounts";
import { startUserSession } from "@/server/auth/cookies";
import { publicRoute, readJson } from "@/server/http";

// Shape only; `registerWithPassword` enforces the email and password rules (422).
const bodySchema = z.object({
  email: z.string().max(320),
  password: z.string().max(1024),
  name: z.string().max(200).optional(),
  setupCode: z.string().max(64).optional(),
});

export const POST = publicRoute(async (req) => {
  const body = await readJson(req, bodySchema);
  const { userId, claimedLegacy } = await registerWithPassword(body);
  const res = NextResponse.json({ ok: true, claimedLegacy }, { status: 201 });
  await startUserSession(res, req, userId);
  return res;
});
