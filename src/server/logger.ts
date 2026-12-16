/**
 * Minimal structured logger. Emits one JSON line per event.
 * Never pass learner content, prompts or secrets as fields — log identifiers and
 * counts only. Set LOG_LEVEL=debug for verbose output.
 */
type Level = "debug" | "info" | "warn" | "error";
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = ORDER[(process.env.LOG_LEVEL as Level) ?? "info"] ?? ORDER.info;

const SECRET_PATTERN = /(sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]+)/g;

function emit(level: Level, event: string, fields: Record<string, unknown> = {}) {
  if (ORDER[level] < threshold || process.env.VITEST) return;
  const line = JSON.stringify({ t: new Date().toISOString(), level, event, ...fields }).replace(SECRET_PATTERN, "[redacted]");
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const logger = {
  debug: (event: string, fields?: Record<string, unknown>) => emit("debug", event, fields),
  info: (event: string, fields?: Record<string, unknown>) => emit("info", event, fields),
  warn: (event: string, fields?: Record<string, unknown>) => emit("warn", event, fields),
  error: (event: string, fields?: Record<string, unknown>) => emit("error", event, fields),
};

export function errorFields(error: unknown): Record<string, unknown> {
  if (error instanceof Error) return { errorName: error.name, errorMessage: error.message.slice(0, 300) };
  return { errorMessage: String(error).slice(0, 300) };
}
