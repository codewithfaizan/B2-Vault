import type { MOCK_AI_SCENARIOS } from "@/server/config/env";
import { aiError, type AiProvider, type ProviderRequest, type ProviderResult } from "./types";

export type MockScenario = (typeof MOCK_AI_SCENARIOS)[number];

/**
 * Deterministic provider for development, CI and tests. It never makes network calls.
 * Scenarios simulate every failure mode the gateway must handle (MOCK_AI_SCENARIO).
 */
export class MockProvider implements AiProvider {
  readonly name = "mock" as const;
  readonly model = "mock-model";
  calls = 0;

  constructor(private readonly scenario: MockScenario = "normal") {}

  async generate(
    req: ProviderRequest,
    opts: { signal: AbortSignal; timeoutMs: number },
  ): Promise<ProviderResult> {
    this.calls++;
    if (opts.signal.aborted) throw aiError("AI_CANCELLED", "The AI request was cancelled");
    switch (this.scenario) {
      case "quota_exhausted":
        throw aiError("AI_QUOTA_EXHAUSTED", "The Gemini free-tier daily quota is used up (simulated)", {
          retryAfterSeconds: 3600,
        });
      case "rate_limited":
        throw aiError("AI_RATE_LIMITED", "The Gemini free-tier rate limit was reached (simulated)", {
          retryAfterSeconds: 30,
        });
      case "invalid_key":
        throw aiError("AI_INVALID_KEY", "The Gemini API key was rejected (simulated)");
      case "unavailable":
        throw aiError("AI_MODEL_UNAVAILABLE", "The AI service is temporarily unavailable (simulated)");
      case "timeout":
        throw aiError("AI_TIMEOUT", "The AI service took too long to respond (simulated)");
      case "malformed_json":
        return { text: '{"answer": "unterminated', usage: usage(req, 8) };
      case "invalid_response":
        return { text: JSON.stringify({ unexpected: true }), usage: usage(req, 4) };
      case "normal": {
        const text = JSON.stringify(req.mockOutput());
        return { text, usage: usage(req, Math.ceil(text.length / 4)) };
      }
    }
  }
}

function usage(req: ProviderRequest, outputTokens: number) {
  const inputTokens = Math.ceil((req.system.length + req.prompt.length) / 4);
  return { inputTokens, outputTokens, thoughtTokens: 0, totalTokens: inputTokens + outputTokens };
}
