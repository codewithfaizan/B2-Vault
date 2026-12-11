import { describe, expect, it } from "vitest";
import { applyRubric, isRegression, scoreMcq, topicRatios, updateMastery } from "@/server/domain/mastery";

describe("mastery rules", () => {
  it("moves mastery toward the score ratio with an EMA and clamps to [0, 1]", () => {
    expect(updateMastery(0, 1)).toBe(0.35);
    expect(updateMastery(0.5, 0.5)).toBe(0.5);
    expect(updateMastery(0.8, 0)).toBe(0.52);
    expect(updateMastery(1.7, 2)).toBe(1);
    expect(updateMastery(-1, -1)).toBe(0);
  });

  it("detects a regression of at least 0.1", () => {
    expect(isRegression(0.6, 0.5)).toBe(true);
    expect(isRegression(0.6, 0.55)).toBe(false);
    expect(isRegression(0.5, 0.6)).toBe(false);
  });

  it("scores MCQs deterministically", () => {
    expect(scoreMcq(2, 2, 1)).toBe(1);
    expect(scoreMcq(1, 2, 1)).toBe(0);
    expect(scoreMcq(null, 2, 1)).toBe(0);
  });

  it("clamps proposed rubric points, ignores unknown/duplicate criteria and re-sums", () => {
    const rubric = [
      { id: "c1", description: "a", points: 2 },
      { id: "c2", description: "b", points: 1 },
      { id: "c3", description: "c", points: 2 },
    ];
    const r = applyRubric(rubric, [
      { criterionId: "c1", points: 99, comment: "great" },
      { criterionId: "c1", points: 0 },
      { criterionId: "c2", points: -3 },
      { criterionId: "zz", points: 50 },
      { criterionId: "c3", points: 1.3 },
    ]);
    expect(r.criteria).toEqual([
      { criterionId: "c1", points: 2, comment: "great" },
      { criterionId: "c2", points: 0, comment: "" },
      { criterionId: "c3", points: 1.5, comment: "" },
    ]);
    expect(r.score).toBe(3.5);
    expect(r.maxScore).toBe(5);
    expect(applyRubric(rubric, []).score).toBe(0);
    expect(applyRubric(rubric, [{ criterionId: "c1", points: Number.NaN }]).score).toBe(0);
  });

  it("computes per-topic score ratios over evaluated answers only", () => {
    const r = topicRatios([
      { topicId: "a", score: 1, maxScore: 1 },
      { topicId: "a", score: 1, maxScore: 3 },
      { topicId: "b", score: null, maxScore: 3 },
      { topicId: null, score: 1, maxScore: 1 },
    ]);
    expect([...r]).toEqual([["a", 0.5]]);
  });
});
