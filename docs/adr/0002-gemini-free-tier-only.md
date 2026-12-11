# ADR-0002: Gemini Developer API (free tier only) via the Interactions API

- Status: Accepted (2026-11-28)

## Context

The user wants no additional AI billing and no local models. Gemini `gemini-3.8-flash` was verified on 2026-11-28 as Stable with a "Free of charge" free tier. Free-tier data may be used by Google to improve products. The Interactions API is GA and recommended. It stores interactions by default (1 day on the free tier).

## Decision

- `AiProvider` interface with two implementations: `GeminiProvider` (`@google/genai`, `ai.interactions.create`) and `MockProvider` (deterministic fixtures, error simulation). `AI_PROVIDER=disabled` is a third, explicit state.
- `AI_BILLING_MODE` accepts only `free_only`. Any other value puts AI in a `policy_violation` state: AI calls are refused, readiness reports `degraded`, and the rest of the app keeps working (AI misconfiguration never crashes the app).
- The model must be in a **free-tier allowlist** (`gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-2.5-flash-lite`). This is a config constant reviewed against the pricing page. A non-allowlisted model is refused (`AI_POLICY_VIOLATION`); no request is ever sent with it.
- No tools are sent (no search grounding, code execution or URL context); no `service_tier`; `store: false`; `max_output_tokens` per operation; SDK retries and automatic continuation are off, so one call is exactly one request.
- **No fallback**: errors normalise to `AI_*` codes. Quota or rate-limit responses are surfaced and never retried against another model or provider.
- Every AI task is a typed definition: prompt version, input, Zod output schema, prompt builder, deterministic mock. Structured output uses `response_format` with `z.toJSONSchema(schema)`. The response is _always_ re-validated with Zod.
- Personal content is sent only after the user accepts a versioned disclosure (`User.aiConsentAt`, `aiConsentVersion`) and only on explicit user action.
- Usage is accounted per request (`AIRequest`, `AIUsageEvent`). Prompts and responses are not logged.
- Local quotas (per user and per project, per minute and per rolling 24 h) are reserved atomically under a PostgreSQL advisory lock before the provider is called. When the provider reports `AI_RATE_LIMITED` or `AI_QUOTA_EXHAUSTED`, further calls pause (using Google's `retryDelay` hint, else 60 s / 1 h) until the cooldown ends or a later call succeeds.
- Identical requests already in flight are rejected (`AI_DUPLICATE_IN_FLIGHT`). Tasks may opt into short-lived result caching; Q&A answers are not stored.
- Untrusted content (documents, notes, answers) is wrapped in per-request random fences, and every system prompt that handles it states that fenced text is data, not instructions.

## Consequences

- Zero AI cost; deterministic tests; the app is fully usable with `AI_PROVIDER=mock` or `disabled`.
  − Free-tier quotas are per Google project and not published per model in docs, so defaults are conservative and configurable.
  − If Google changes free-tier eligibility, the allowlist must be updated manually (intentional — no silent paid usage).
