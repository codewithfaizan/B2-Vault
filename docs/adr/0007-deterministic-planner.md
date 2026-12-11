# ADR-0007: Deterministic roadmap planner; AI is advisory

- Status: Accepted (2026-11-28)

## Context

LLMs are unreliable at arithmetic, calendar feasibility and constraint satisfaction. Study plans must be reproducible, auditable and adapt predictably.

## Decision

`server/domain/planner` is a pure function `plan(input) → PlanResult`:

1. Validate dates (target after today; at least one available minute) and topics.
2. Build the prerequisite graph; reject cycles (reported as a path).
3. Remaining work per topic = `estimatedMinutes × (1 − mastery)` (minimum 15 min unless mastered ≥ 0.85, which leaves revision only).
4. Priority = normalised weight (official weight if present; else past-paper frequency _only when evidence exists_; else uniform) × (1.2 − mastery) × difficulty factor. The weight source is recorded per topic (`OFFICIAL | INFERRED_PAST_PAPERS | DEFAULT`).
5. Kahn topological order with a priority queue (prerequisites first, higher priority earlier).
6. Reserve a final revision window (≈10% of days, 1–7 days). Fill LEARN blocks day by day within capacity (minimum block 20 min). Add PRACTICE after each topic, and spaced REVISE tasks at +1, +3 and +7 days when capacity allows. The revision window gets REVISE tasks for weak and high-weight topics plus a MOCK exam.
7. Feasibility: `FEASIBLE` (≤ 85% capacity), `TIGHT` (≤ 100%), `INFEASIBLE` (lowest-priority work left unscheduled and listed, with recommendations).
8. `inputHash = sha256(canonical input)` de-duplicates identical regenerations.

Gemini may explain priorities, enrich objectives and suggest activities. Its output is validated: unknown topic IDs are discarded, and it cannot change dates, durations or ordering.

## Consequences

- Reproducible, unit-testable, explainable plans.
  − Heuristic weights are simple. They are tuned through evaluation datasets, not an LLM.
