/* Reading the board as an algorithm, and walking it.
 *
 * Because an edge stores node *ids* rather than coordinates, the drawing on
 * the board already is a graph — no inference, no guessing from pixel
 * positions. This module turns that graph into a list of steps, and the board
 * renders one step at a time.
 *
 * A step is a complete snapshot rather than a delta. That matters for two
 * reasons: scrubbing backwards is just an array index, and playback state can
 * be shared across the room as a single integer, because both people can
 * recompute the same step list from the same board.
 */

import type { EdgeShape, Highlight, NodeShape, NodeState, Scene } from "./shapes";

export type Algorithm = "bfs" | "dfs" | "preorder" | "inorder" | "postorder" | "scan";

export const ALGORITHMS: { id: Algorithm; label: string; needs: "graph" | "array" }[] = [
  { id: "bfs", label: "BFS", needs: "graph" },
  { id: "dfs", label: "DFS", needs: "graph" },
  { id: "preorder", label: "Pre-order", needs: "graph" },
  { id: "inorder", label: "In-order", needs: "graph" },
  { id: "postorder", label: "Post-order", needs: "graph" },
  { id: "scan", label: "Scan", needs: "array" },
];

export interface Step {
  /** The node being handled right now, if any. */
  visiting: string | null;
  /** Nodes waiting their turn — the queue for BFS, the stack for DFS. */
  frontier: string[];
  /** Everything already dealt with. */
  visited: string[];
  /** Nodes emitted into the answer, in order. */
  order: string[];
  /** One line describing what just happened, shown under the timeline. */
  note: string;
  /** For array algorithms: which cells to mark. */
  cells?: { arrayId: string; marks: [number, NodeState][] };
}

interface Graph {
  /** Neighbours of each node, ordered left-to-right by position. */
  adjacency: Map<string, string[]>;
  nodes: Map<string, NodeShape>;
}

/* Neighbours are sorted by x, then y. On a tree drawn the way anyone draws a
   tree — children below their parent, left child to the left — this recovers
   the child order the algorithms need, without asking the user to label
   anything. */
export function buildGraph(scene: Scene): Graph {
  const adjacency = new Map<string, string[]>();
  for (const id of scene.nodes.keys()) adjacency.set(id, []);

  for (const shape of scene.shapes) {
    if (shape.kind !== "edge") continue;
    const edge = shape as EdgeShape;
    if (!scene.nodes.has(edge.from) || !scene.nodes.has(edge.to)) continue;

    adjacency.get(edge.from)!.push(edge.to);
    // An undirected edge is walkable both ways; a directed one is not.
    if (!edge.directed) adjacency.get(edge.to)!.push(edge.from);
  }

  for (const [id, neighbours] of adjacency) {
    const unique = [...new Set(neighbours)];
    unique.sort((a, b) => {
      const na = scene.nodes.get(a)!;
      const nb = scene.nodes.get(b)!;
      return na.x - nb.x || na.y - nb.y;
    });
    adjacency.set(id, unique);
  }

  return { adjacency, nodes: scene.nodes };
}

/** A sensible start: the topmost node, which on a tree is the root. */
export function defaultStart(scene: Scene): string | null {
  let best: NodeShape | null = null;
  for (const node of scene.nodes.values()) {
    if (!best || node.y < best.y || (node.y === best.y && node.x < best.x)) best = node;
  }
  return best?.id ?? null;
}

export function planTraversal(scene: Scene, algorithm: Algorithm, startId: string | null): Step[] {
  if (algorithm === "scan") return planScan(scene);
  if (!startId || !scene.nodes.has(startId)) return [];

  const graph = buildGraph(scene);
  const label = (id: string) => graph.nodes.get(id)?.label || "?";

  switch (algorithm) {
    case "bfs":
      return planBreadthFirst(graph, startId, label);
    case "dfs":
      return planDepthFirst(graph, startId, label);
    default:
      return planTreeOrder(graph, startId, algorithm, label);
  }
}

function planBreadthFirst(graph: Graph, startId: string, label: (id: string) => string): Step[] {
  const steps: Step[] = [];
  const queue: string[] = [startId];
  const seen = new Set<string>([startId]);
  const visited: string[] = [];
  const order: string[] = [];

  steps.push({
    visiting: null,
    frontier: [...queue],
    visited: [],
    order: [],
    note: `Start at ${label(startId)}. Queue: [${label(startId)}]`,
  });

  while (queue.length) {
    const current = queue.shift()!;
    order.push(current);

    const added: string[] = [];
    for (const next of graph.adjacency.get(current) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
      added.push(next);
    }

    steps.push({
      visiting: current,
      frontier: [...queue],
      visited: [...visited],
      order: [...order],
      note: added.length
        ? `Visit ${label(current)}, enqueue ${added.map(label).join(", ")}`
        : `Visit ${label(current)} — nothing new to enqueue`,
    });

    visited.push(current);
  }

  steps.push({
    visiting: null,
    frontier: [],
    visited: [...visited],
    order: [...order],
    note: `Done. Order: ${order.map(label).join(" → ")}`,
  });
  return steps;
}

function planDepthFirst(graph: Graph, startId: string, label: (id: string) => string): Step[] {
  const steps: Step[] = [];
  const stack: string[] = [startId];
  const seen = new Set<string>();
  const visited: string[] = [];
  const order: string[] = [];

  steps.push({
    visiting: null,
    frontier: [...stack],
    visited: [],
    order: [],
    note: `Start at ${label(startId)}. Stack: [${label(startId)}]`,
  });

  while (stack.length) {
    const current = stack.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    order.push(current);

    // Pushed in reverse so the leftmost child comes off the stack first,
    // which is the order a person reading the drawing would expect.
    const next = (graph.adjacency.get(current) ?? []).filter((id) => !seen.has(id));
    for (let i = next.length - 1; i >= 0; i -= 1) stack.push(next[i]!);

    steps.push({
      visiting: current,
      frontier: [...stack],
      visited: [...visited],
      order: [...order],
      note: next.length
        ? `Visit ${label(current)}, push ${next.map(label).join(", ")}`
        : `Visit ${label(current)} — dead end, backtrack`,
    });

    visited.push(current);
  }

  steps.push({
    visiting: null,
    frontier: [],
    visited: [...visited],
    order: [...order],
    note: `Done. Order: ${order.map(label).join(" → ")}`,
  });
  return steps;
}

/* Pre/in/post-order treat the graph as a tree rooted at the start node:
   neighbours other than the parent are children, left to right. In-order uses
   the first half of the children as the left subtree, which is exactly the
   usual meaning on a binary tree and a reasonable reading elsewhere. */
function planTreeOrder(
  graph: Graph,
  rootId: string,
  algorithm: "preorder" | "inorder" | "postorder",
  label: (id: string) => string,
): Step[] {
  const steps: Step[] = [];
  const order: string[] = [];
  const visited: string[] = [];
  const seen = new Set<string>();

  const emit = (id: string, note: string, stack: string[]) => {
    order.push(id);
    steps.push({
      visiting: id,
      frontier: [...stack],
      visited: [...visited],
      order: [...order],
      note,
    });
    visited.push(id);
  };

  const walk = (id: string, parent: string | null, stack: string[]) => {
    if (seen.has(id)) return;
    seen.add(id);

    const children = (graph.adjacency.get(id) ?? []).filter((c) => c !== parent && !seen.has(c));
    const nextStack = [...stack, id];

    if (algorithm === "preorder") {
      emit(id, `Visit ${label(id)} before its children`, stack);
      for (const child of children) walk(child, id, nextStack);
      return;
    }

    if (algorithm === "postorder") {
      for (const child of children) walk(child, id, nextStack);
      emit(id, `Visit ${label(id)} after its children`, stack);
      return;
    }

    const middle = Math.ceil(children.length / 2);
    for (const child of children.slice(0, middle)) walk(child, id, nextStack);
    emit(id, `Visit ${label(id)} between its subtrees`, stack);
    for (const child of children.slice(middle)) walk(child, id, nextStack);
  };

  steps.push({
    visiting: null,
    frontier: [rootId],
    visited: [],
    order: [],
    note: `Root at ${label(rootId)}`,
  });
  walk(rootId, null, []);

  steps.push({
    visiting: null,
    frontier: [],
    visited: [...visited],
    order: [...order],
    note: `Done. Order: ${order.map(label).join(" → ")}`,
  });
  return steps;
}

/** Left-to-right over the first array on the board. */
function planScan(scene: Scene): Step[] {
  const array = scene.shapes.find((s) => s.kind === "array");
  if (!array || array.kind !== "array" || !array.cells.length) return [];

  const steps: Step[] = [];
  for (let i = 0; i < array.cells.length; i += 1) {
    const marks: [number, NodeState][] = [];
    for (let j = 0; j < i; j += 1) marks.push([j, "visited"]);
    marks.push([i, "visiting"]);

    steps.push({
      visiting: null,
      frontier: [],
      visited: [],
      order: [],
      note: `i = ${i}, value ${array.cells[i] || "·"}`,
      cells: { arrayId: array.id, marks },
    });
  }

  steps.push({
    visiting: null,
    frontier: [],
    visited: [],
    order: [],
    note: `Scanned ${array.cells.length} cells`,
    cells: {
      arrayId: array.id,
      marks: array.cells.map((_, i) => [i, "visited"] as [number, NodeState]),
    },
  });
  return steps;
}

/** Turn one step into the highlight map the renderer consumes. */
export function highlightFor(step: Step | undefined): Highlight {
  const nodes = new Map<string, NodeState>();
  const cells = new Map<string, Map<number, NodeState>>();
  if (!step) return { nodes, cells };

  for (const id of step.visited) nodes.set(id, "visited");
  for (const id of step.frontier) nodes.set(id, "frontier");
  if (step.visiting) nodes.set(step.visiting, "visiting");

  if (step.cells) cells.set(step.cells.arrayId, new Map(step.cells.marks));
  return { nodes, cells };
}
