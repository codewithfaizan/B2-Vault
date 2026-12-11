import "server-only";
import { GoogleGenAI } from "@google/genai";
import {
  aiError,
  type AiProvider,
  type ProviderRequest,
  type ProviderResult,
  type TokenUsage,
} from "./types";
import type { AppError } from "@/server/http/errors";

/** The minimal surface of the SDK the provider uses (injectable for tests). */
export interface InteractionsClient {
  interactions: {
    create(params: Record<string, unknown>, options: Record<string, unknown>): Promise<unknown>;
  };
}

interface InteractionLike {
  id?: string;
  status?: string;
  output_text?: string;
  steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
  usage?: {
    total_input_tokens?: number;
    total_output_tokens?: number;
    total_thought_tokens?: number;
    total_tokens?: number;
  };
  errors?: Array<{ message?: string; code?: number | string }>;
}

/**
 * Gemini Developer API via the Interactions API (`@google/genai`).
 *
 * Free-tier safeguards built into every request:
 *   - no tools (no Google Search grounding, code execution or URL context — potentially chargeable);
 *   - `store: false` (no server-side retention of the interaction where the API allows it);
 *   - no `service_tier` (never requests priority/paid tiers);
 *   - SDK retries and automatic continuation disabled, so one call = one request against the quota;
 *   - a bounded `max_output_tokens`.
 * There is no fallback: every failure is normalised to an AI_* error and surfaced.
 */
export class GeminiProvider implements AiProvider {
  readonly name = "gemini" as const;
  private readonly client: InteractionsClient;

  constructor(
    apiKey: string,
    readonly model: string,
    client?: InteractionsClient,
  ) {
    this.client =
      client ??
      (new GoogleGenAI({
        apiKey,
        httpOptions: { retryOptions: { attempts: 1 } },
      }) as unknown as InteractionsClient);
  }

  async generate(
    req: ProviderRequest,
    opts: { signal: AbortSignal; timeoutMs: number },
  ): Promise<ProviderResult> {
    let raw: unknown;
    try {
      raw = await this.client.interactions.create(
        {
          model: this.model,
          system_instruction: req.system,
          input: req.prompt,
          store: false,
          automatic_continuation: false,
          generation_config: { max_output_tokens: req.maxOutputTokens, temperature: req.temperature },
          response_format: { type: "text", mime_type: "application/json", schema: req.jsonSchema },
        },
        { signal: opts.signal, timeout: opts.timeoutMs, maxRetries: 0 },
      );
    } catch (e) {
      throw classifyGeminiError(e, opts.signal);
    }
    return interpretInteraction(raw);
  }
}

export function interpretInteraction(raw: unknown): ProviderResult {
  const it = (raw ?? {}) as InteractionLike;
  const usage = toUsage(it.usage);
  switch (it.status) {
    case "completed": {
      const text = extractText(it);
      if (!text) throw aiError("AI_INVALID_RESPONSE", "The AI returned an empty response");
      return { text, usage };
    }
    case "incomplete":
    case "requires_continuation":
    case "budget_exceeded":
      throw aiError("AI_INVALID_RESPONSE", "The AI response was cut off before it finished");
    case "failed": {
      const msg = (it.errors ?? []).map((e) => e.message ?? "").join(" ");
      if (/safety|blocked|prohibited|recitation/i.test(msg)) {
        throw aiError("AI_BLOCKED", "The AI declined to answer this request (content filter)");
      }
      throw aiError("AI_INVALID_RESPONSE", "The AI request failed");
    }
    default:
      throw aiError(
        "AI_UNEXPECTED_RESPONSE",
        `Unexpected AI response status: ${String(it.status ?? "none")}`,
      );
  }
}

function extractText(it: InteractionLike): string {
  if (typeof it.output_text === "string" && it.output_text.trim()) return it.output_text;
  const parts: string[] = [];
  for (const step of it.steps ?? []) {
    if (step.type !== "model_output") continue;
    for (const c of step.content ?? []) if (c.type === "text" && c.text) parts.push(c.text);
  }
  return parts.join("");
}

function toUsage(u: InteractionLike["usage"]): TokenUsage {
  const inputTokens = u?.total_input_tokens ?? 0;
  const outputTokens = u?.total_output_tokens ?? 0;
  const thoughtTokens = u?.total_thought_tokens ?? 0;
  return {
    inputTokens,
    outputTokens,
    thoughtTokens,
    totalTokens: u?.total_tokens ?? inputTokens + outputTokens + thoughtTokens,
  };
}

/** Parses Google's RetryInfo `retryDelay` ("37s" / "1.5s") from an error body or message. */
function retryAfterSeconds(text: string): number | undefined {
  const m =
    /"?retryDelay"?\s*[:=]\s*"?(\d+(?:\.\d+)?)s/i.exec(text) ?? /retry in (\d+(?:\.\d+)?)\s*s/i.exec(text);
  return m ? Math.ceil(Number(m[1])) : undefined;
}

/**
 * Normalises SDK/HTTP failures. Messages are generic: upstream error bodies are not echoed to users
 * (they can contain request details), and the API key never appears in them.
 */
export function classifyGeminiError(e: unknown, signal?: AbortSignal): AppError {
  const err = e as {
    name?: string;
    constructor?: { name?: string };
    status?: number;
    message?: string;
    error?: unknown;
    body?: string;
  };
  const name = `${err?.constructor?.name ?? ""} ${err?.name ?? ""}`;
  const text = `${err?.message ?? ""} ${typeof err?.body === "string" ? err.body : ""} ${safeJson(err?.error)}`;

  if (signal?.aborted && !/Timeout/.test(name))
    return aiError("AI_CANCELLED", "The AI request was cancelled", undefined, e);
  if (/Timeout/.test(name) || err?.status === 504 || /DEADLINE_EXCEEDED/.test(text)) {
    return aiError("AI_TIMEOUT", "The AI service took too long to respond", undefined, e);
  }
  if (/Abort/.test(name)) return aiError("AI_CANCELLED", "The AI request was cancelled", undefined, e);

  const status = typeof err?.status === "number" ? err.status : undefined;
  if (status === 429 || /RESOURCE_EXHAUSTED/.test(text)) {
    const retry = retryAfterSeconds(text);
    if (/per[ _-]?day|PerDay|daily/i.test(text)) {
      return aiError(
        "AI_QUOTA_EXHAUSTED",
        "The Gemini free-tier daily quota is used up. AI features will be available again after the quota resets; everything else keeps working.",
        retry ? { retryAfterSeconds: retry } : undefined,
        e,
      );
    }
    return aiError(
      "AI_RATE_LIMITED",
      "The Gemini free-tier rate limit was reached. Please wait a moment and try again.",
      { retryAfterSeconds: retry ?? 60 },
      e,
    );
  }
  if (status === 401 || status === 403 || /API_KEY_INVALID|API key not valid|PERMISSION_DENIED/i.test(text)) {
    return aiError(
      "AI_INVALID_KEY",
      "The Gemini API key was rejected. Check GEMINI_API_KEY in your environment.",
      undefined,
      e,
    );
  }
  if (status === 404) {
    return aiError(
      "AI_MODEL_UNAVAILABLE",
      "The configured Gemini model is not available for this API key",
      undefined,
      e,
    );
  }
  if (status === 400 && /location is not supported|FAILED_PRECONDITION/i.test(text)) {
    return aiError(
      "AI_MODEL_UNAVAILABLE",
      "The Gemini API is not available for this account or region",
      undefined,
      e,
    );
  }
  if (status !== undefined && status >= 500) {
    return aiError("AI_MODEL_UNAVAILABLE", "The AI service is temporarily unavailable", undefined, e);
  }
  if (/Connection|fetch failed|ECONNRESET|ENOTFOUND|EAI_AGAIN/i.test(`${name} ${text}`)) {
    return aiError("AI_MODEL_UNAVAILABLE", "Could not reach the AI service", undefined, e);
  }
  return aiError(
    "AI_UNEXPECTED_RESPONSE",
    "The AI service returned an unexpected error",
    status ? { status } : undefined,
    e,
  );
}

function safeJson(v: unknown): string {
  if (v === undefined || v === null) return "";
  try {
    return JSON.stringify(v);
  } catch {
    return "";
  }
}
