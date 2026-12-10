import type { Sql } from "../db.ts";
import { getAiProvider } from "../ai/gateway.ts";
import { recordHealth } from "../health.ts";
import { buildSystemPrompt, TASK_AGENT } from "../core/instructions.ts";
import { extractJson, InvalidModelOutputError } from "../core/json.ts";
import type { AiTask } from "../core/types.ts";
import { agentRole, checkAiBudget, finishRun, requireEnabled, startRun } from "./registry.ts";

export interface AiRunOptions<T> {
  task: AiTask;
  prompt: string;
  /** Structured inputs (used by the mock provider and stored for auditing). */
  context: Record<string, unknown>;
  jobId: string | null;
  parse: (raw: unknown) => T;
  maxTokens?: number;
}

/**
 * Run one AI task: build the layered prompt, enforce the daily budget, call
 * the configured provider, validate the JSON output and record the run.
 */
export async function runAi<T>(sql: Sql, options: AiRunOptions<T>): Promise<{ value: T; runId: string; provider: string }> {
  const role = await agentRole(sql, TASK_AGENT[options.task]);
  requireEnabled(role);
  const provider = getAiProvider();
  if (!provider.isMock) await checkAiBudget(sql);

  const system = buildSystemPrompt(options.task, role);
  const runId = await startRun(sql, role, options.task, options.jobId, options.context, provider.name, provider.model);

  let result;
  try {
    result = await provider.complete({
      task: options.task,
      system,
      prompt: options.prompt,
      context: options.context,
      maxTokens: options.maxTokens,
    });
    if (!provider.isMock) await recordHealth(sql, `ai:${provider.name}`, "ai", true);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!provider.isMock) await recordHealth(sql, `ai:${provider.name}`, "ai", false, message);
    await finishRun(sql, runId, { ok: false, error: message });
    throw error;
  }

  try {
    const value = options.parse(extractJson(result.text));
    await finishRun(sql, runId, { ok: true, output: value, tokensIn: result.tokensIn, tokensOut: result.tokensOut });
    return { value, runId, provider: provider.name };
  } catch (error) {
    const message = error instanceof InvalidModelOutputError ? error.message : `Invalid output: ${String(error)}`;
    await finishRun(sql, runId, {
      ok: false,
      error: message,
      output: { raw: result.text.slice(0, 4000) },
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
    });
    throw error;
  }
}
