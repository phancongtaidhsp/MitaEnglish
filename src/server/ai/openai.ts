import { z } from "zod";
import { logger } from "@/server/logger";
import { apiKey } from "./config";
import { AIError, type AIProvider, type ChatRequest, type StructuredRequest, type TokenUsage } from "./provider";

const MAX_ATTEMPTS = 3;

interface CompletionResponse {
  choices?: { message?: { content?: string | null; refusal?: string | null }; finish_reason?: string }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string; type?: string; code?: string };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** JSON Schema for OpenAI strict structured outputs (all properties required, no extras). */
export function toStrictJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { target: "draft-7", io: "output" }) as Record<string, unknown>;
  delete json.$schema;
  const visit = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const obj = node as Record<string, unknown>;
    if (obj.type === "object" && obj.properties) {
      obj.additionalProperties = false;
      obj.required = Object.keys(obj.properties as object);
    }
    for (const v of Object.values(obj)) {
      if (Array.isArray(v)) v.forEach(visit);
      else visit(v);
    }
  };
  visit(json);
  return json;
}

/** OpenAI-compatible Chat Completions provider (works with any compatible base URL). */
export class OpenAIProvider implements AIProvider {
  readonly name = "openai";
  constructor(private readonly baseUrl: string) {}

  private async call(body: Record<string, unknown>, timeoutMs: number, task: string): Promise<CompletionResponse> {
    let lastError: AIError | null = null;
    let tokenParam: "max_completion_tokens" | "max_tokens" = "max_completion_tokens";
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const payload = { ...body };
      const limit = payload.max_completion_tokens;
      if (tokenParam === "max_tokens") {
        delete payload.max_completion_tokens;
        payload.max_tokens = limit;
      }
      try {
        const res = await fetch(`${this.baseUrl}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey()}` },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(timeoutMs),
        });
        const json = (await res.json().catch(() => ({}))) as CompletionResponse;
        if (res.ok) return json;
        const message = json.error?.message ?? `HTTP ${res.status}`;
        // Some OpenAI-compatible servers only accept max_tokens.
        if (res.status === 400 && /max_completion_tokens/.test(message) && tokenParam !== "max_tokens") {
          tokenParam = "max_tokens";
          attempt--;
          continue;
        }
        if (res.status === 429)
          lastError = new AIError("AI_RATE_LIMITED", "The AI provider is rate-limiting requests. Try again shortly.", true);
        else if (res.status >= 500) lastError = new AIError("AI_PROVIDER_ERROR", "The AI provider had a temporary error.", true);
        else {
          logger.warn("ai.request_rejected", { task, status: res.status });
          throw new AIError("AI_PROVIDER_ERROR", `The AI provider rejected the request (${res.status}). Check the model name and API key.`);
        }
      } catch (error) {
        if (error instanceof AIError && !error.retryable) throw error;
        if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
          lastError = new AIError("AI_TIMEOUT", "The AI request timed out.", true);
        } else if (!(error instanceof AIError)) {
          lastError = new AIError("AI_PROVIDER_ERROR", "Could not reach the AI provider.", true);
        } else lastError = error;
      }
      if (attempt < MAX_ATTEMPTS) await sleep(500 * 2 ** (attempt - 1) + Math.random() * 250);
    }
    throw lastError ?? new AIError("AI_PROVIDER_ERROR", "AI request failed");
  }

  private usage(json: CompletionResponse): TokenUsage {
    return { inputTokens: json.usage?.prompt_tokens ?? 0, outputTokens: json.usage?.completion_tokens ?? 0 };
  }

  async generateStructured<T>(model: string, req: StructuredRequest<T>) {
    const json = await this.call(
      {
        model,
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.user },
        ],
        response_format: {
          type: "json_schema",
          json_schema: { name: req.schemaName, strict: true, schema: toStrictJsonSchema(req.schema) },
        },
        max_completion_tokens: req.maxOutputTokens,
      },
      req.timeoutMs,
      req.task,
    );
    const message = json.choices?.[0]?.message;
    const usage = this.usage(json);
    if (message?.refusal) throw new AIError("AI_REFUSED", "The AI declined this request.", false, usage);
    if (json.choices?.[0]?.finish_reason === "length")
      throw new AIError("AI_INVALID_OUTPUT", "The AI response was cut off. Increase the token limit in Settings.", false, usage);
    let parsed: unknown;
    try {
      parsed = JSON.parse(message?.content ?? "");
    } catch {
      throw new AIError("AI_INVALID_OUTPUT", "The AI returned malformed JSON.", false, usage);
    }
    const result = req.schema.safeParse(parsed);
    if (!result.success) throw new AIError("AI_INVALID_OUTPUT", "The AI response did not match the expected structure.", false, usage);
    return { data: result.data, usage: this.usage(json) };
  }

  async chat(model: string, req: ChatRequest) {
    const json = await this.call(
      {
        model,
        messages: [{ role: "system", content: req.system }, ...req.messages],
        max_completion_tokens: req.maxOutputTokens,
      },
      req.timeoutMs,
      req.task,
    );
    const message = json.choices?.[0]?.message;
    if (message?.refusal) throw new AIError("AI_REFUSED", "The AI declined this request.");
    return { text: message?.content?.trim() ?? "", usage: this.usage(json) };
  }
}
