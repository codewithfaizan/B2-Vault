import type { z } from "zod";
import { AppError } from "@/server/http/errors";

export type AiErrorCode =
  | "AI_DISABLED"
  | "AI_NOT_CONFIGURED"
  | "AI_INVALID_KEY"
  | "AI_POLICY_VIOLATION"
  | "AI_CONSENT_REQUIRED"
  | "AI_QUOTA_EXHAUSTED"
  | "AI_RATE_LIMITED"
  | "AI_MODEL_UNAVAILABLE"
  | "AI_TIMEOUT"
  | "AI_INVALID_RESPONSE"
  | "AI_MALFORMED_JSON"
  | "AI_UNEXPECTED_RESPONSE"
  | "AI_BLOCKED"
  | "AI_INPUT_TOO_LARGE"
  | "AI_CANCELLED"
  | "AI_DUPLICATE_IN_FLIGHT";

export function aiError(code: AiErrorCode, message: string, details?: unknown, cause?: unknown): AppError {
  return new AppError(code, message, details, { cause });
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
}

export const ZERO_USAGE: TokenUsage = { inputTokens: 0, outputTokens: 0, thoughtTokens: 0, totalTokens: 0 };

/** What the gateway asks of a provider. Providers never see task objects or the database. */
export interface ProviderRequest {
  operation: string;
  system: string;
  prompt: string;
  /** JSON Schema for structured output (derived from the task's Zod schema). */
  jsonSchema: Record<string, unknown>;
  maxOutputTokens: number;
  temperature: number;
  /** Deterministic output for the mock provider. Never sent to a real provider. */
  mockOutput: () => unknown;
}

export interface ProviderResult {
  text: string;
  usage: TokenUsage;
}

export interface AiProvider {
  readonly name: "gemini" | "mock";
  readonly model: string;
  generate(req: ProviderRequest, opts: { signal: AbortSignal; timeoutMs: number }): Promise<ProviderResult>;
}

/**
 * A typed AI operation: versioned prompt, validated input/output, deterministic mock.
 * The model only ever produces data that is validated here; it never triggers side effects.
 */
export interface AiTask<I, O> {
  operation: string;
  promptVersion: string;
  input: z.ZodType<I>;
  output: z.ZodType<O>;
  /** True when the input contains the user's personal content (documents, answers, notes). */
  personalData: boolean;
  maxOutputTokens: number;
  temperature: number;
  system: string;
  buildPrompt(input: I): string;
  mock(input: I): O;
  /** Semantic checks beyond the schema (e.g. every cited id was provided). Returns problems. */
  validate?(output: O, input: I): string[];
  /** Reuse a recent successful result for identical input (seconds). Omit to disable. */
  cacheTtlSeconds?: number;
}
