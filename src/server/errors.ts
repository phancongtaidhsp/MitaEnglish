import { ZodError } from "zod";

/** Domain error with an HTTP status and a stable machine-readable code. */
export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const notFound = (what: string) => new AppError("NOT_FOUND", `${what} not found`, 404);
export const conflict = (message: string, details?: unknown) => new AppError("CONFLICT", message, 409, details);
export const badRequest = (message: string, details?: unknown) => new AppError("BAD_REQUEST", message, 400, details);
export const unauthorized = () => new AppError("UNAUTHORIZED", "Please sign in to continue.", 401);
export const forbidden = (code = "FORBIDDEN", message = "You do not have permission to do this.") => new AppError(code, message, 403);

export interface ErrorBody {
  error: { code: string; message: string; details?: unknown };
}

/** Convert any thrown value into a safe, serialisable error body + status. */
export function toErrorResponse(error: unknown): { status: number; body: ErrorBody } {
  if (error instanceof AppError) {
    return { status: error.status, body: { error: { code: error.code, message: error.message, details: error.details } } };
  }
  if (error instanceof ZodError) {
    return {
      status: 422,
      body: {
        error: {
          code: "VALIDATION_ERROR",
          message: "Some fields are invalid",
          details: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        },
      },
    };
  }
  const prismaCode = (error as { code?: string } | null)?.code;
  if (prismaCode === "P2002") {
    return { status: 409, body: { error: { code: "DUPLICATE", message: "This item already exists" } } };
  }
  if (prismaCode === "P2025") {
    return { status: 404, body: { error: { code: "NOT_FOUND", message: "Record not found" } } };
  }
  return { status: 500, body: { error: { code: "INTERNAL_ERROR", message: "Something went wrong. Please try again." } } };
}
