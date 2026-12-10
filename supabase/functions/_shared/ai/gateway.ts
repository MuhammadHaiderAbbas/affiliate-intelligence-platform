// Provider-independent AI gateway. The default is the offline mock provider,
// so the platform runs end to end with no API keys and no cost. Switch with
// AI_PROVIDER; see docs/FREE_SETUP.md for free-tier options.
//
//   mock        offline, deterministic (default)
//   gemini      Google AI Studio API key (free tier)
//   groq        Groq API key (free tier)
//   openrouter  OpenRouter API key; use a model ending in ":free"
//   ollama      a local Ollama server (free, runs on your machine)
//   openai-compatible  any other OpenAI-style endpoint (AI_BASE_URL)
//   anthropic   Claude via the official SDK (paid, optional)

import { Anthropic } from "../deps.ts";
import { env } from "../env.ts";
import { mockComplete } from "../core/mock-ai.ts";
import { PermanentError, type AiRequest, type AiResult } from "../core/types.ts";

export interface AiProvider {
  name: string;
  model: string;
  isMock: boolean;
  complete(req: AiRequest): Promise<AiResult>;
}

interface CompatibleConfig {
  baseUrl: string;
  defaultModel: string;
  needsKey: boolean;
}

// Default models are starting points; set AI_MODEL to any model the provider
// currently offers on its free tier.
const COMPATIBLE: Record<string, CompatibleConfig> = {
  gemini: { baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", defaultModel: "gemini-2.5-flash", needsKey: true },
  groq: { baseUrl: "https://api.groq.com/openai/v1", defaultModel: "llama-3.3-70b-versatile", needsKey: true },
  openrouter: { baseUrl: "https://openrouter.ai/api/v1", defaultModel: "meta-llama/llama-3.3-70b-instruct:free", needsKey: true },
  ollama: { baseUrl: "http://host.docker.internal:11434/v1", defaultModel: "llama3.2", needsKey: false },
  "openai-compatible": { baseUrl: "", defaultModel: "", needsKey: false },
};

/** Map an HTTP failure to retryable (Error) or not (PermanentError). */
function httpFailure(provider: string, status: number, detail: string): Error {
  const message = `${provider} returned HTTP ${status}: ${detail.slice(0, 300)}`;
  return status === 429 || status === 408 || status >= 500 ? new Error(message) : new PermanentError(message);
}

function compatibleProvider(name: string, config: CompatibleConfig): AiProvider {
  const baseUrl = (env("AI_BASE_URL") ?? config.baseUrl).replace(/\/+$/, "");
  const model = env("AI_MODEL") ?? config.defaultModel;
  const apiKey = env("AI_API_KEY");
  if (!baseUrl || !model) throw new PermanentError(`AI provider ${name} needs AI_BASE_URL and AI_MODEL.`);
  if (config.needsKey && !apiKey) throw new PermanentError(`AI provider ${name} needs AI_API_KEY.`);

  return {
    name,
    model,
    isMock: false,
    async complete(req) {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model,
          max_tokens: req.maxTokens ?? 4000,
          temperature: 0.2,
          messages: [
            { role: "system", content: req.system },
            { role: "user", content: req.prompt },
          ],
        }),
        signal: AbortSignal.timeout(90_000),
      });
      const text = await response.text();
      if (!response.ok) throw httpFailure(name, response.status, text);
      const data = JSON.parse(text) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const content = data.choices?.[0]?.message?.content;
      if (!content) throw new Error(`${name} returned an empty response.`);
      return {
        text: content,
        provider: name,
        model,
        tokensIn: data.usage?.prompt_tokens,
        tokensOut: data.usage?.completion_tokens,
      };
    },
  };
}

type Effort = "low" | "medium" | "high" | "xhigh" | "max";

function anthropicProvider(): AiProvider {
  const apiKey = env("AI_API_KEY") ?? env("ANTHROPIC_API_KEY");
  if (!apiKey) throw new PermanentError("AI provider anthropic needs AI_API_KEY (or ANTHROPIC_API_KEY).");
  // Choose the model explicitly (see Anthropic's models overview).
  const model = env("AI_MODEL");
  if (!model) throw new PermanentError("AI provider anthropic needs AI_MODEL.");
  const effort = (env("AI_EFFORT") ?? "medium") as Effort;
  // Opt in for models that support server-side refusal fallbacks.
  const serverFallback = env("AI_SERVER_FALLBACK") === "true";
  const client = new Anthropic({ apiKey });

  return {
    name: "anthropic",
    model,
    isMock: false,
    async complete(req) {
      try {
        const response = await client.beta.messages.create({
          model,
          max_tokens: req.maxTokens ?? 16000,
          output_config: { effort },
          system: req.system,
          messages: [{ role: "user", content: req.prompt }],
          ...(serverFallback
            ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }
            : {}),
        });
        if (response.stop_reason === "refusal") {
          throw new PermanentError(`Claude declined the request (${response.stop_details?.category ?? "no category"}).`);
        }
        const text = response.content
          .map((block) => (block.type === "text" ? block.text : ""))
          .join("");
        return {
          text,
          provider: "anthropic",
          model: response.model,
          tokensIn: response.usage.input_tokens,
          tokensOut: response.usage.output_tokens,
        };
      } catch (error) {
        if (error instanceof PermanentError) throw error;
        if (error instanceof Anthropic.RateLimitError || error instanceof Anthropic.InternalServerError) throw error;
        if (error instanceof Anthropic.APIConnectionError) throw error;
        if (error instanceof Anthropic.APIError) throw new PermanentError(`Claude API error ${error.status}: ${error.message}`);
        throw error;
      }
    },
  };
}

const mockProvider: AiProvider = {
  name: "mock",
  model: "mock-deterministic",
  isMock: true,
  complete: (req) => Promise.resolve(mockComplete(req)),
};

export function getAiProvider(): AiProvider {
  const name = (env("AI_PROVIDER") ?? "mock").toLowerCase();
  if (name === "mock") return mockProvider;
  if (name === "anthropic") return anthropicProvider();
  const config = COMPATIBLE[name];
  if (!config) throw new PermanentError(`Unknown AI_PROVIDER "${name}".`);
  return compatibleProvider(name, config);
}
