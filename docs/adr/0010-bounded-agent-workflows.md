# ADR-0010: Agents are fixed, bounded workflows over typed tools

- Status: Accepted (2026-12-05)

## Context

The workspace needs "agent" behaviour — weekly summaries, remediation of weak topics, topic notes — that runs in the background, survives restarts, and can be extended to future modules (career, projects, research). Constraints: Gemini free tier only (small daily quotas), uploaded content is untrusted (prompt injection), and the LLM must never execute SQL, shell commands or unrestricted filesystem operations, nor bypass authorisation.

An open-ended "LLM picks the next tool" loop would spend several model calls per run, make quota use unpredictable, and let injected document text steer which tools are called.

## Decision

- **Workflows are code, not model output.** Each workflow (`src/server/agent/workflows.ts`) is a fixed sequence of steps on the persistent job runtime (ADR-0004): checkpointed, retried with backoff, cancellable, lease-protected.
- **Tools are the whole capability surface** (`src/server/agent/tools.ts`): Zod-validated input and output, `read`/`write` permission, timeout, per-user scoping through existing services (ownership checks included), and an audit event per call (`agent.tool.<name>`, actor `AGENT`, metadata = outcome and duration only — never content). There is no SQL, shell, network or filesystem tool.
- Each workflow declares the tools it may call; a step may make at most 4 tool calls. Disallowed tools or an exceeded budget fail the job terminally.
- **AI drafts text only, and only when the user opted in for the run** (`useAi`, consent required at start and re-checked by the gateway). Any AI failure (quota, rate limit, outage, invalid output) falls back to deterministic output and is reported in the job output (`fallbackReason`); no other provider is tried.
- Agent writes are non-destructive: generated notes are upserted by slug and never overwrite notes the user wrote; memory items are user-visible, editable, deletable and capped (oldest `AGENT_HISTORY` dropped first).

## Consequences

- \+ Predictable quota use (≤ 1 AI call per run), testable without AI, injection cannot change what the agent does.
- \+ New modules add workflows by composing existing tools.
- − Less flexible than free-form agents; new behaviour needs code. Acceptable for a personal workspace on the free tier.
