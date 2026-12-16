import { NextResponse } from "next/server";

/** Liveness probe (no database access) for Docker and the E2E runner. */
export function GET() {
  return NextResponse.json({ ok: true, service: "vocabflow" });
}
