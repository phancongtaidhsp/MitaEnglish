import { createHash } from "node:crypto";
import type { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { canUseAi } from "@/server/auth/current-user";
import type { Actor } from "@/server/auth/types";
import { prisma, withWriteLock } from "@/server/db";
import { logger } from "@/server/logger";
import { AI_NOT_ALLOWED_MESSAGE } from "@/lib/ai-access";
import { addDaysToKey, dayKey, DEFAULT_TIMEZONE, startOfDayKey } from "@/lib/time";
import { getAiConfig, type AiConfig } from "./config";
import { MockProvider } from "./mock";
import { OpenAIProvider } from "./openai";
import { AIError, type AIProvider, type ChatMessage, type TokenUsage } from "./provider";

/**
 * AI orchestration: access gate → availability → cache → budget → in-flight dedupe →
 * provider call (with retries) → validation → usage logging → cache write.
 *
 * Every call is made on behalf of an actor. The access gate (spec §7.4: ADMIN or `aiAccess`)
 * runs before anything else, so no route can reach the cache, the budget or the provider
 * without it. Cache entries and usage logs belong to the caller; budgets stay system-wide.
 */

/** Throws AI_NOT_ALLOWED (403) unless the actor may use AI. */
export function requireAiAccess(actor: Actor): void {
  if (!canUseAi(actor)) throw new AIError("AI_NOT_ALLOWED", AI_NOT_ALLOWED_MESSAGE);
}

/** Gate + configuration for a call: AI_NOT_ALLOWED first, then AI_DISABLED (no key, no model, or the user's own switch). */
async function configFor(actor: Actor): Promise<AiConfig> {
  requireAiAccess(actor);
  const config = await getAiConfig(actor);
  if (!config.enabled) throw new AIError("AI_DISABLED", config.reason ?? "AI is not available.");
  return config;
}

const inflight = new Map<string, Promise<unknown>>();

export function providerFor(config: AiConfig): AIProvider {
  return config.provider === "mock" ? new MockProvider() : new OpenAIProvider(config.baseUrl);
}

export function cacheKey(parts: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export function estimateCostUsd(usage: TokenUsage, config: Pick<AiConfig, "inputPricePerMTok" | "outputPricePerMTok">): number | null {
  if (config.inputPricePerMTok === null || config.outputPricePerMTok === null) return null;
  return (usage.inputTokens * config.inputPricePerMTok + usage.outputTokens * config.outputPricePerMTok) / 1_000_000;
}

/** System-wide AI spend (budgets cover every user), by days of the app's default timezone. */
export async function spentUsd(now = new Date()) {
  const timezone = DEFAULT_TIMEZONE;
  const today = dayKey(now, timezone);
  const dayStart = startOfDayKey(today, timezone);
  const monthStart = startOfDayKey(`${today.slice(0, 8)}01`, timezone);
  const [day, month] = await Promise.all([
    prisma.aIUsageLog.aggregate({ where: { createdAt: { gte: dayStart } }, _sum: { costUsd: true } }),
    prisma.aIUsageLog.aggregate({ where: { createdAt: { gte: monthStart } }, _sum: { costUsd: true } }),
  ]);
  return { today: day._sum.costUsd ?? 0, month: month._sum.costUsd ?? 0, tomorrow: addDaysToKey(today, 1) };
}

/** Throws AI_BUDGET_EXCEEDED when the worst-case cost of the next request would exceed a limit. */
export async function assertWithinBudget(config: AiConfig, estimatedInputTokens: number, maxOutputTokens: number) {
  const worst = estimateCostUsd({ inputTokens: estimatedInputTokens, outputTokens: maxOutputTokens }, config);
  if (worst === null) {
    // Without token prices spend cannot be measured. A configured budget must not be silently ignored:
    // fail closed for real providers (the mock provider never costs money).
    const budgetSet = config.dailyBudgetUsd !== null || config.monthlyBudgetUsd !== null;
    if (budgetSet && config.provider !== "mock") {
      // Same code as an exhausted budget, so callers (e.g. import batches) pause the same way.
      throw new AIError(
        "AI_BUDGET_EXCEEDED",
        "An AI budget is set, but token prices are unknown, so spending cannot be checked. An administrator must enter the model's prices in Admin → AI provider & budget (or clear the budget) to use AI.",
      );
    }
    return;
  }
  const spent = await spentUsd();
  if (config.dailyBudgetUsd !== null && spent.today + worst > config.dailyBudgetUsd) {
    throw new AIError("AI_BUDGET_EXCEEDED", `Daily AI budget reached ($${spent.today.toFixed(2)} of $${config.dailyBudgetUsd}).`);
  }
  if (config.monthlyBudgetUsd !== null && spent.month + worst > config.monthlyBudgetUsd) {
    throw new AIError("AI_BUDGET_EXCEEDED", `Monthly AI budget reached ($${spent.month.toFixed(2)} of $${config.monthlyBudgetUsd}).`);
  }
}

async function logUsage(entry: {
  userId: string;
  task: string;
  config: AiConfig;
  usage: TokenUsage;
  cached: boolean;
  success: boolean;
  errorCode?: string;
  latencyMs: number;
}) {
  await withWriteLock(() =>
    prisma.aIUsageLog.create({
      data: {
        userId: entry.userId,
        task: entry.task,
        provider: entry.config.provider,
        model: entry.config.model || "unconfigured",
        inputTokens: entry.usage.inputTokens,
        outputTokens: entry.usage.outputTokens,
        costUsd: entry.cached ? 0 : estimateCostUsd(entry.usage, entry.config),
        cached: entry.cached,
        success: entry.success,
        errorCode: entry.errorCode ?? null,
        latencyMs: entry.latencyMs,
      },
    }),
  );
}

export interface StructuredTask<T> {
  task: string;
  promptVersion: string;
  system: string;
  user: string;
  schemaName: string;
  schema: z.ZodType<T>;
  /** Values that identify the request for caching (defaults to system + user). */
  cacheInput?: unknown;
  /** Cache lifetime; null = no expiry, 0 = do not cache. */
  ttlDays?: number | null;
  maxOutputTokens?: number;
  /** Skip the cache read (regenerate) but still write the new result. */
  bypassCache?: boolean;
}

export interface TaskResult<T> {
  data: T;
  cached: boolean;
  model: string;
  usage: TokenUsage;
}

export async function runStructured<T>(actor: Actor, t: StructuredTask<T>): Promise<TaskResult<T>> {
  const config = await configFor(actor);
  const userId = actor.id;
  // The user id is part of the key: a cached answer is never served to another user.
  const key = cacheKey({
    task: t.task,
    v: t.promptVersion,
    model: config.model,
    provider: config.provider,
    input: t.cacheInput ?? [t.system, t.user],
    userId,
  });
  const ttl = t.ttlDays === undefined ? null : t.ttlDays;

  if (!t.bypassCache && ttl !== 0) {
    const hit = await prisma.aIResponseCache.findFirst({ where: { key, userId } });
    if (hit && (!hit.expiresAt || hit.expiresAt > new Date())) {
      const parsed = t.schema.safeParse(hit.response);
      if (parsed.success) {
        await withWriteLock(() =>
          prisma.aIResponseCache.update({ where: { key }, data: { hitCount: { increment: 1 }, lastHitAt: new Date() } }),
        );
        await logUsage({
          userId,
          task: t.task,
          config,
          usage: { inputTokens: 0, outputTokens: 0 },
          cached: true,
          success: true,
          latencyMs: 0,
        });
        return { data: parsed.data, cached: true, model: hit.model, usage: { inputTokens: 0, outputTokens: 0 } };
      }
    }
  }

  const existing = inflight.get(key) as Promise<TaskResult<T>> | undefined;
  if (existing) return existing;

  const run = (async (): Promise<TaskResult<T>> => {
    const maxOutputTokens = t.maxOutputTokens ?? config.maxOutputTokens;
    await assertWithinBudget(config, Math.ceil((t.system.length + t.user.length) / 3.5), maxOutputTokens);
    const started = Date.now();
    try {
      const { data, usage } = await providerFor(config).generateStructured(config.model, {
        task: t.task,
        system: t.system,
        user: t.user,
        schemaName: t.schemaName,
        schema: t.schema,
        maxOutputTokens,
        timeoutMs: config.timeoutMs,
      });
      await logUsage({ userId, task: t.task, config, usage, cached: false, success: true, latencyMs: Date.now() - started });
      if (ttl !== 0) {
        const expiresAt = ttl ? new Date(Date.now() + ttl * 86_400_000) : null;
        await withWriteLock(() =>
          prisma.aIResponseCache.upsert({
            where: { key },
            create: {
              key,
              userId,
              task: t.task,
              model: config.model,
              promptVersion: t.promptVersion,
              response: data as Prisma.InputJsonValue,
              expiresAt,
            },
            update: {
              response: data as Prisma.InputJsonValue,
              model: config.model,
              promptVersion: t.promptVersion,
              createdAt: new Date(),
              expiresAt,
            },
          }),
        );
      }
      return { data, cached: false, model: config.model, usage };
    } catch (error) {
      const code = error instanceof AIError ? error.code : "AI_PROVIDER_ERROR";
      logger.warn("ai.task_failed", { task: t.task, code });
      await logUsage({
        userId,
        task: t.task,
        config,
        usage: error instanceof AIError && error.usage ? error.usage : { inputTokens: 0, outputTokens: 0 },
        cached: false,
        success: false,
        errorCode: code,
        latencyMs: Date.now() - started,
      });
      throw error;
    }
  })();
  inflight.set(key, run);
  try {
    return await run;
  } finally {
    inflight.delete(key);
  }
}

export async function runChat(actor: Actor, task: string, system: string, messages: ChatMessage[], maxOutputTokens?: number) {
  const config = await configFor(actor);
  const userId = actor.id;
  const limit = maxOutputTokens ?? Math.min(config.maxOutputTokens, 1500);
  await assertWithinBudget(config, Math.ceil((system.length + messages.reduce((n, m) => n + m.content.length, 0)) / 3.5), limit);
  const started = Date.now();
  try {
    const { text, usage } = await providerFor(config).chat(config.model, {
      task,
      system,
      messages,
      maxOutputTokens: limit,
      timeoutMs: config.timeoutMs,
    });
    await logUsage({ userId, task, config, usage, cached: false, success: true, latencyMs: Date.now() - started });
    return { text, model: config.model, usage };
  } catch (error) {
    const code = error instanceof AIError ? error.code : "AI_PROVIDER_ERROR";
    await logUsage({
      userId,
      task,
      config,
      usage: { inputTokens: 0, outputTokens: 0 },
      cached: false,
      success: false,
      errorCode: code,
      latencyMs: Date.now() - started,
    });
    throw error;
  }
}

/** Clears the cache of every user (admin-only at the route). */
export async function clearAiCache(task?: string) {
  return withWriteLock(() => prisma.aIResponseCache.deleteMany({ where: task ? { task } : {} }));
}
