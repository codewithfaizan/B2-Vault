/**
 * Mastery and scoring rules (pure, deterministic). AI never decides these: it may only propose
 * rubric points, which are clamped and re-summed here.
 */

/** Weight of the newest assessment result in the exponential moving average. */
export const MASTERY_ALPHA = 0.35;
/** A drop of at least this much mastery is reported as a regression. */
export const REGRESSION_DROP = 0.1;
/** Topics below this mastery (after assessment) are considered weak. */
export const WEAK_THRESHOLD = 0.5;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** EMA update: mastery' = mastery + α · (score ratio − mastery). */
export function updateMastery(current: number, scoreRatio: number, alpha = MASTERY_ALPHA): number {
  return round3(clamp01(clamp01(current) + alpha * (clamp01(scoreRatio) - clamp01(current))));
}

export function isRegression(before: number, after: number): boolean {
  return before - after >= REGRESSION_DROP - 1e-9;
}

export function scoreMcq(selected: number | null | undefined, correct: number, maxPoints: number): number {
  return selected === correct ? maxPoints : 0;
}

export interface RubricCriterion {
  id: string;
  description: string;
  points: number;
}

export interface CriterionScore {
  criterionId: string;
  points: number;
  comment?: string;
}

/**
 * Normalises proposed criterion scores against the rubric: unknown criteria are dropped, duplicates
 * keep the first, each score is clamped to [0, criterion max] and rounded to 0.5, missing criteria
 * score 0. The total is always the re-computed sum, never a model-provided number.
 */
export function applyRubric(
  rubric: RubricCriterion[],
  proposed: CriterionScore[],
): { criteria: Array<Required<CriterionScore>>; score: number; maxScore: number } {
  const byId = new Map<string, CriterionScore>();
  for (const p of proposed) if (!byId.has(p.criterionId)) byId.set(p.criterionId, p);
  const criteria = rubric.map((c) => {
    const p = byId.get(c.id);
    const raw = Number.isFinite(p?.points) ? p!.points : 0;
    const points = Math.round(Math.min(c.points, Math.max(0, raw)) * 2) / 2;
    return { criterionId: c.id, points, comment: (p?.comment ?? "").slice(0, 500) };
  });
  const score = criteria.reduce((a, c) => a + c.points, 0);
  const maxScore = rubric.reduce((a, c) => a + c.points, 0);
  return { criteria, score, maxScore };
}

/** Per-topic score ratio over evaluated answers. */
export function topicRatios(
  items: Array<{ topicId: string | null; score: number | null; maxScore: number }>,
): Map<string, number> {
  const sums = new Map<string, { s: number; m: number }>();
  for (const it of items) {
    if (!it.topicId || it.score === null || it.maxScore <= 0) continue;
    const cur = sums.get(it.topicId) ?? { s: 0, m: 0 };
    cur.s += it.score;
    cur.m += it.maxScore;
    sums.set(it.topicId, cur);
  }
  return new Map([...sums].map(([k, v]) => [k, round3(v.s / v.m)]));
}
