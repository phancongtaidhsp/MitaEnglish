import type { z } from "zod";

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface StructuredRequest<T> {
  task: string;
  system: string;
  user: string;
  schemaName: string;
  schema: z.ZodType<T>;
  maxOutputTokens: number;
  timeoutMs: number;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  task: string;
  system: string;
  messages: ChatMessage[];
  maxOutputTokens: number;
  timeoutMs: number;
}

/**
 * Provider abstraction. Implementations: OpenAI-compatible HTTP (openai.ts)
 * and a deterministic mock used in automated tests (mock.ts). Add new
 * providers by implementing this interface and registering them in index.ts.
 */
export interface AIProvider {
  readonly name: string;
  generateStructured<T>(model: string, req: StructuredRequest<T>): Promise<{ data: T; usage: TokenUsage }>;
  chat(model: string, req: ChatRequest): Promise<{ text: string; usage: TokenUsage }>;
}

export class AIError extends Error {
  constructor(
    public readonly code:
      | "AI_DISABLED"
      | "AI_NOT_ALLOWED"
      | "AI_BUDGET_EXCEEDED"
      | "AI_TIMEOUT"
      | "AI_RATE_LIMITED"
      | "AI_PROVIDER_ERROR"
      | "AI_INVALID_OUTPUT"
      | "AI_REFUSED",
    message: string,
    public readonly retryable = false,
    /** Tokens consumed by a failed call (e.g. truncated or invalid output), so budgets still count them. */
    public readonly usage?: TokenUsage,
  ) {
    super(message);
    this.name = "AIError";
  }
}
