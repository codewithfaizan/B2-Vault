import { describe, expect, it } from "vitest";
import { ancestorsOf, findCycle, topologicalOrder, type Edge } from "@/server/domain/graph";

const e = (topicId: string, prerequisiteId: string): Edge => ({ topicId, prerequisiteId });

describe("findCycle", () => {
  it("returns null for a DAG", () => {
    expect(findCycle(["a", "b", "c"], [e("b", "a"), e("c", "b"), e("c", "a")])).toBeNull();
  });
  it("finds a direct and an indirect cycle with a closed path", () => {
    const direct = findCycle([], [e("a", "b"), e("b", "a")])!;
    expect(direct[0]).toBe(direct[direct.length - 1]);
    expect(new Set(direct)).toEqual(new Set(["a", "b"]));
    const indirect = findCycle([], [e("a", "b"), e("b", "c"), e("c", "a"), e("d", "a")])!;
    expect(new Set(indirect)).toEqual(new Set(["a", "b", "c"]));
  });
  it("detects self loops", () => {
    expect(findCycle([], [e("a", "a")])).toEqual(["a", "a"]);
  });
  it("handles large graphs without recursion limits", () => {
    const edges = Array.from({ length: 20_000 }, (_, i) => e(`n${i + 1}`, `n${i}`));
    expect(findCycle([], edges)).toBeNull();
    expect(findCycle([], [...edges, e("n0", "n20000")])).not.toBeNull();
  });
});

describe("topologicalOrder", () => {
  it("places prerequisites first and breaks ties by priority, then input order", () => {
    const order = topologicalOrder(["c", "a", "b", "d"], [e("c", "a")], (id) => (id === "b" ? 10 : 0));
    expect(order.indexOf("a")).toBeLessThan(order.indexOf("c"));
    expect(order[0]).toBe("b");
    expect(order).toEqual(["b", "a", "c", "d"]);
  });
  it("throws on cycles and ignores edges to unknown nodes", () => {
    expect(() => topologicalOrder(["a", "b"], [e("a", "b"), e("b", "a")])).toThrow(/cycle/);
    expect(topologicalOrder(["a"], [e("a", "zzz")])).toEqual(["a"]);
  });
});

describe("ancestorsOf", () => {
  it("collects transitive prerequisites", () => {
    expect(ancestorsOf("d", [e("d", "c"), e("c", "b"), e("b", "a"), e("x", "y")])).toEqual(
      new Set(["c", "b", "a"]),
    );
  });
});
