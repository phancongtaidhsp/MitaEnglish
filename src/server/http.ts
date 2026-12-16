import { NextResponse, type NextRequest } from "next/server";
import type { z } from "zod";
import { AIError } from "@/server/ai/provider";
import { badRequest, toErrorResponse } from "@/server/errors";
import { errorFields, logger } from "@/server/logger";

type Params = Record<string, string>;
export interface RouteCtx<P extends Params = Params> {
  params: Promise<P>;
}

const AI_STATUS: Record<AIError["code"], number> = {
  AI_DISABLED: 409,
  AI_BUDGET_EXCEEDED: 402,
  AI_TIMEOUT: 504,
  AI_RATE_LIMITED: 429,
  AI_PROVIDER_ERROR: 502,
  AI_INVALID_OUTPUT: 502,
  AI_REFUSED: 422,
};

/** Wrap a route handler with centralized error handling and JSON responses. */
export function route<P extends Params = Params>(fn: (req: NextRequest, params: P) => Promise<unknown>) {
  return async (req: NextRequest, ctx: RouteCtx<P>) => {
    try {
      const params = ctx?.params ? await ctx.params : ({} as P);
      const result = await fn(req, params);
      if (result instanceof Response) return result;
      return NextResponse.json(result ?? { ok: true });
    } catch (error) {
      if (error instanceof AIError) {
        return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: AI_STATUS[error.code] });
      }
      const { status, body } = toErrorResponse(error);
      if (status >= 500) logger.error("api.error", { path: req.nextUrl.pathname, method: req.method, ...errorFields(error) });
      return NextResponse.json(body, { status });
    }
  };
}

export async function readJson<T extends z.ZodType>(req: NextRequest, schema: T): Promise<z.infer<T>> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw badRequest("Request body must be valid JSON");
  }
  return schema.parse(body);
}

export function searchParams(req: NextRequest): Record<string, string> {
  return Object.fromEntries(req.nextUrl.searchParams.entries());
}
