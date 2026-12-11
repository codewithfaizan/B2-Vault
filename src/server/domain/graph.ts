/**
 * Prerequisite graph utilities. Edge (topic → prerequisite) means "topic requires prerequisite".
 */

export interface Edge {
  topicId: string;
  prerequisiteId: string;
}

/** Returns one cycle as an ordered list of node ids (first === last), or null if acyclic. */
export function findCycle(nodes: Iterable<string>, edges: Edge[]): string[] | null {
  const adj = new Map<string, string[]>();
  for (const n of nodes) adj.set(n, []);
  for (const e of edges) {
    if (!adj.has(e.topicId)) adj.set(e.topicId, []);
    if (!adj.has(e.prerequisiteId)) adj.set(e.prerequisiteId, []);
    adj.get(e.topicId)!.push(e.prerequisiteId);
  }
  const WHITE = 0,
    GREY = 1,
    BLACK = 2;
  const color = new Map<string, number>();
  const parent = new Map<string, string>();

  // Iterative DFS (no recursion limit for large syllabi).
  for (const start of [...adj.keys()].sort()) {
    if ((color.get(start) ?? WHITE) !== WHITE) continue;
    const stack: Array<{ node: string; idx: number }> = [{ node: start, idx: 0 }];
    color.set(start, GREY);
    while (stack.length) {
      const frame = stack[stack.length - 1]!;
      const next = adj.get(frame.node)![frame.idx++];
      if (next === undefined) {
        color.set(frame.node, BLACK);
        stack.pop();
        continue;
      }
      const c = color.get(next) ?? WHITE;
      if (c === GREY) {
        // Reconstruct cycle next → … → frame.node → next
        const cycle = [next];
        for (let i = stack.length - 1; i >= 0 && stack[i]!.node !== next; i--) cycle.push(stack[i]!.node);
        cycle.push(next);
        return cycle.reverse();
      }
      if (c === WHITE) {
        color.set(next, GREY);
        parent.set(next, frame.node);
        stack.push({ node: next, idx: 0 });
      }
    }
  }
  return null;
}

/**
 * Kahn topological order (prerequisites before dependents). Among available nodes, the one
 * with the highest priority comes first; ties break on the provided stable order.
 * Throws if the graph has a cycle.
 */
export function topologicalOrder(
  nodes: string[],
  edges: Edge[],
  priority: (id: string) => number = () => 0,
): string[] {
  const indexOf = new Map(nodes.map((n, i) => [n, i]));
  const remaining = new Map<string, number>(nodes.map((n) => [n, 0])); // unmet prerequisites
  const dependents = new Map<string, string[]>(nodes.map((n) => [n, []]));
  for (const e of edges) {
    if (!indexOf.has(e.topicId) || !indexOf.has(e.prerequisiteId)) continue;
    remaining.set(e.topicId, remaining.get(e.topicId)! + 1);
    dependents.get(e.prerequisiteId)!.push(e.topicId);
  }
  const better = (a: string, b: string) => {
    const pa = priority(a),
      pb = priority(b);
    return pa !== pb ? pa > pb : indexOf.get(a)! < indexOf.get(b)!;
  };
  const ready = nodes.filter((n) => remaining.get(n) === 0);
  const out: string[] = [];
  while (ready.length) {
    let bestIdx = 0;
    for (let i = 1; i < ready.length; i++) if (better(ready[i]!, ready[bestIdx]!)) bestIdx = i;
    const [n] = ready.splice(bestIdx, 1);
    out.push(n!);
    for (const d of dependents.get(n!)!) {
      const r = remaining.get(d)! - 1;
      remaining.set(d, r);
      if (r === 0) ready.push(d);
    }
  }
  if (out.length !== nodes.length) throw new Error("Prerequisite graph contains a cycle");
  return out;
}

/** All transitive prerequisites of a node. */
export function ancestorsOf(id: string, edges: Edge[]): Set<string> {
  const byTopic = new Map<string, string[]>();
  for (const e of edges) {
    const list = byTopic.get(e.topicId) ?? [];
    list.push(e.prerequisiteId);
    byTopic.set(e.topicId, list);
  }
  const seen = new Set<string>();
  const stack = [...(byTopic.get(id) ?? [])];
  while (stack.length) {
    const n = stack.pop()!;
    if (seen.has(n)) continue;
    seen.add(n);
    stack.push(...(byTopic.get(n) ?? []));
  }
  return seen;
}
