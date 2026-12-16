import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { OpenAIProvider, toStrictJsonSchema } from "@/server/ai/openai";
import { sentenceEvaluationSchema } from "@/server/ai/schemas";

/**
 * AI response validation with a stubbed `fetch`: no network, no real provider, no cost.
 * The provider must reject malformed, truncated, refused and off-schema output and retry transient errors.
 */

const schema = z.strictObject({ word: z.string(), score: z.number() });
const req = { task: "test", system: "s", user: "u", schemaName: "t", schema, maxOutputTokens: 100, timeoutMs: 5_000 };

function completion(content: string | null, extra: Record<string, unknown> = {}) {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content }, finish_reason: "stop", ...extra }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    }),
    {
      status: 200,
      headers: { "Content-Type": "application/json" },
    },
  );
}

describe("OpenAI-compatible provider: structured output validation", () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    process.env.OPENAI_API_KEY = "test-key-not-real";
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.OPENAI_API_KEY;
  });
  const provider = new OpenAIProvider("http://provider.invalid/v1");

  it("returns validated data and token usage", async () => {
    fetchMock.mockResolvedValueOnce(completion(JSON.stringify({ word: "mitigate", score: 90 })));
    const r = await provider.generateStructured("model-x", req);
    expect(r.data).toEqual({ word: "mitigate", score: 90 });
    expect(r.usage).toEqual({ inputTokens: 10, outputTokens: 5 });
    const body = JSON.parse(String(fetchMock.mock.calls[0]![1]!.body));
    expect(body.response_format.json_schema.strict).toBe(true);
  });

  it("rejects malformed JSON", async () => {
    fetchMock.mockResolvedValueOnce(completion("{not json"));
    await expect(provider.generateStructured("m", req)).rejects.toMatchObject({ code: "AI_INVALID_OUTPUT" });
  });

  it("rejects output that does not match the schema, keeping the usage for budgets", async () => {
    fetchMock.mockResolvedValueOnce(completion(JSON.stringify({ word: "x", score: "high", extra: 1 })));
    await expect(provider.generateStructured("m", req)).rejects.toMatchObject({
      code: "AI_INVALID_OUTPUT",
      usage: { inputTokens: 10, outputTokens: 5 },
    });
  });

  it("rejects truncated output and refusals", async () => {
    fetchMock.mockResolvedValueOnce(completion('{"word":"x"', { finish_reason: "length" }));
    await expect(provider.generateStructured("m", req)).rejects.toMatchObject({ code: "AI_INVALID_OUTPUT" });
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ choices: [{ message: { content: null, refusal: "no" } }] }), { status: 200 }),
    );
    await expect(provider.generateStructured("m", req)).rejects.toMatchObject({ code: "AI_REFUSED" });
  });

  it("retries rate limits with backoff, then succeeds", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "slow down" } }), { status: 429 }))
      .mockResolvedValueOnce(completion(JSON.stringify({ word: "ok", score: 1 })));
    const r = await provider.generateStructured("m", req);
    expect(r.data.word).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry a rejected request (bad key or model)", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: { message: "bad model" } }), { status: 404 }));
    await expect(provider.generateStructured("m", req)).rejects.toMatchObject({ code: "AI_PROVIDER_ERROR" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("strict JSON schema conversion", () => {
  it("marks every property required and forbids extras, recursively", () => {
    const json = toStrictJsonSchema(sentenceEvaluationSchema) as {
      required: string[];
      additionalProperties: boolean;
      properties: { mistakes: { items: { required: string[]; additionalProperties: boolean } } };
    };
    expect(json.additionalProperties).toBe(false);
    expect(json.required).toEqual(
      expect.arrayContaining(["isCorrect", "score", "correctedSentence", "mistakes", "betterAlternatives", "targetWordUsedCorrectly"]),
    );
    expect(json.properties.mistakes.items.additionalProperties).toBe(false);
    expect(json.properties.mistakes.items.required).toEqual(["original", "correction", "explanationVietnamese"]);
  });
});
