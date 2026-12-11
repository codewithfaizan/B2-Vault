import { describe, expect, it } from "vitest";
import {
  classifyGeminiError,
  GeminiProvider,
  interpretInteraction,
  type InteractionsClient,
} from "@/server/ai/gemini";
import type { ProviderRequest } from "@/server/ai/types";

const req: ProviderRequest = {
  operation: "test.op",
  system: "system text",
  prompt: "prompt text",
  jsonSchema: { type: "object" },
  maxOutputTokens: 123,
  temperature: 0.2,
  mockOutput: () => ({}),
};

function fakeClient(response: unknown | (() => never)) {
  const calls: Array<{ params: Record<string, unknown>; options: Record<string, unknown> }> = [];
  const client: InteractionsClient = {
    interactions: {
      async create(params, options) {
        calls.push({ params, options });
        if (typeof response === "function") return (response as () => never)();
        return response;
      },
    },
  };
  return { client, calls };
}

const opts = () => ({ signal: new AbortController().signal, timeoutMs: 5000 });

describe("GeminiProvider request shape (free-tier safeguards)", () => {
  it("sends no tools, no service tier, store:false, no SDK retries, no auto-continuation", async () => {
    const { client, calls } = fakeClient({
      id: "i1",
      status: "completed",
      output_text: '{"ok":true}',
      usage: { total_input_tokens: 10, total_output_tokens: 5, total_thought_tokens: 2, total_tokens: 17 },
    });
    const p = new GeminiProvider("secret-key-value", "gemini-3.8-flash", client);
    const r = await p.generate(req, opts());
    expect(r).toEqual({
      text: '{"ok":true}',
      usage: { inputTokens: 10, outputTokens: 5, thoughtTokens: 2, totalTokens: 17 },
    });
    const { params, options } = calls[0]!;
    expect(params).toMatchObject({
      model: "gemini-3.8-flash",
      system_instruction: "system text",
      input: "prompt text",
      store: false,
      automatic_continuation: false,
      generation_config: { max_output_tokens: 123, temperature: 0.2 },
      response_format: { type: "text", mime_type: "application/json", schema: { type: "object" } },
    });
    expect(params).not.toHaveProperty("tools");
    expect(params).not.toHaveProperty("service_tier");
    expect(params).not.toHaveProperty("background");
    expect(options).toMatchObject({ maxRetries: 0, timeout: 5000 });
    expect(JSON.stringify(params)).not.toContain("secret-key-value");
  });

  it("normalises SDK errors instead of leaking them", async () => {
    const { client } = fakeClient(() => {
      throw Object.assign(new Error("API key not valid. Please pass a valid API key."), { status: 400 });
    });
    const p = new GeminiProvider("k", "gemini-3.8-flash", client);
    await expect(p.generate(req, opts())).rejects.toMatchObject({ code: "AI_INVALID_KEY" });
  });
});

describe("interpretInteraction", () => {
  it("falls back to model_output steps when output_text is absent", () => {
    const r = interpretInteraction({
      id: "x",
      status: "completed",
      steps: [
        { type: "thought" },
        {
          type: "model_output",
          content: [
            { type: "text", text: '{"a":' },
            { type: "text", text: "1}" },
          ],
        },
      ],
    });
    expect(r.text).toBe('{"a":1}');
    expect(r.usage.totalTokens).toBe(0);
  });

  it.each([
    [{ status: "completed", output_text: "  " }, "AI_INVALID_RESPONSE"],
    [{ status: "incomplete" }, "AI_INVALID_RESPONSE"],
    [{ status: "requires_continuation" }, "AI_INVALID_RESPONSE"],
    [{ status: "failed", errors: [{ message: "Response blocked due to SAFETY" }] }, "AI_BLOCKED"],
    [{ status: "failed", errors: [{ message: "internal" }] }, "AI_INVALID_RESPONSE"],
    [{ status: "weird" }, "AI_UNEXPECTED_RESPONSE"],
    [null, "AI_UNEXPECTED_RESPONSE"],
  ])("maps %j to %s", (raw, code) => {
    expect(() => interpretInteraction(raw)).toThrow(expect.objectContaining({ code }));
  });
});

describe("classifyGeminiError", () => {
  const httpErr = (status: number, message: string, error?: unknown) =>
    Object.assign(new Error(message), { status, error });

  it("distinguishes daily quota exhaustion from per-minute rate limits", () => {
    const daily = classifyGeminiError(
      httpErr(429, "You exceeded your current quota", {
        error: {
          status: "RESOURCE_EXHAUSTED",
          details: [{ violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] }],
        },
      }),
    );
    expect(daily.code).toBe("AI_QUOTA_EXHAUSTED");
    expect(daily.status).toBe(429);

    const minute = classifyGeminiError(
      httpErr(429, "Resource exhausted", {
        error: {
          details: [
            { violations: [{ quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier" }] },
            { retryDelay: "37s" },
          ],
        },
      }),
    );
    expect(minute.code).toBe("AI_RATE_LIMITED");
    expect(minute.details).toEqual({ retryAfterSeconds: 37 });
  });

  it.each([
    [httpErr(401, "unauthenticated"), "AI_INVALID_KEY"],
    [httpErr(403, "PERMISSION_DENIED"), "AI_INVALID_KEY"],
    [httpErr(404, "models/x is not found"), "AI_MODEL_UNAVAILABLE"],
    [httpErr(400, "User location is not supported for the API use."), "AI_MODEL_UNAVAILABLE"],
    [httpErr(503, "overloaded"), "AI_MODEL_UNAVAILABLE"],
    [httpErr(504, "deadline"), "AI_TIMEOUT"],
    [httpErr(400, "Invalid JSON payload"), "AI_UNEXPECTED_RESPONSE"],
    [new TypeError("fetch failed"), "AI_MODEL_UNAVAILABLE"],
  ])("maps %s to %s", (err, code) => {
    expect(classifyGeminiError(err).code).toBe(code);
  });

  it("detects timeouts and cancellation by error class", () => {
    class APIConnectionTimeoutError extends Error {}
    class APIUserAbortError extends Error {}
    expect(classifyGeminiError(new APIConnectionTimeoutError("timed out")).code).toBe("AI_TIMEOUT");
    expect(classifyGeminiError(new APIUserAbortError("aborted")).code).toBe("AI_CANCELLED");
    const ac = new AbortController();
    ac.abort();
    expect(classifyGeminiError(new Error("whatever"), ac.signal).code).toBe("AI_CANCELLED");
  });

  it("never echoes upstream error bodies in the user-facing message", () => {
    const e = classifyGeminiError(httpErr(400, "Invalid value at 'contents' (prompt: my secret notes)"));
    expect(e.message).not.toContain("secret");
  });
});
