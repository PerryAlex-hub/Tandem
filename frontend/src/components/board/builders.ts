/* Turning notation into a laid-out structure.
 *
 * Building a ten-node tree circle by circle is slower than drawing it on
 * paper, which defeats the point of having a shared board at all. Every
 * problem already hands you the structure in a compact form — LeetCode's
 * level-order array, an edge list, a matrix — so the board takes that form
 * directly and does the drawing.
 *
 * Each builder returns ordinary shapes. A generated tree is made of the same
 * nodes and edges you would have placed by hand, so once it lands you can drag
 * it, rename it, add to it or erase parts of it like anything else. Nothing
 * here is a special "generated" object with its own rules.
 */

import {
  CELL,
  NODE_R,
  type ArrayShape,
  type EdgeShape,
  type MatrixShape,
  type NodeShape,
  type Shape,
  newId,
} from "./shapes";

export type Structure = "tree" | "list" | "graph" | "array" | "matrix" | "stack";

export interface Recipe {
  id: Structure;
  label: string;
  /** What the input means, shown above the box. */
  hint: string;
  /** Dropped into the box when you pick this structure. */
  sample: string;
}

export const RECIPES: Recipe[] = [
  {
    id: "tree",
    label: "Binary tree",
    hint: "Level order, LeetCode style. null for a missing child.",
    sample: "[3,9,20,null,null,15,7]",
  },
  {
    id: "list",
    label: "Linked list",
    hint: "Values in order. Cycles: add a trailing index to link back to.",
    sample: "[1,2,3,4,5]",
  },
  {
    id: "graph",
    label: "Graph",
    hint: "One edge per line: a-b undirected, a>b directed, a-b:w weighted.",
    sample: "1-2\n1-3\n2-4\n3-4\n4-5",
  },
  {
    id: "array",
    label: "Array",
    hint: "Values in order. They land in a numbered row.",
    sample: "[2,7,11,15,3,6]",
  },
  {
    id: "matrix",
    label: "Grid / matrix",
    hint: "Rows of values. Rows may be bracketed or one per line.",
    sample: "[[1,1,0],[1,0,0],[0,0,1]]",
  },
  {
    id: "stack",
    label: "Stack / queue",
    hint: "Values top to bottom. Lands as a numbered column.",
    sample: "[4,8,15,16]",
  },
];

export interface BuildOptions {
  /** Where the structure is anchored, in board coordinates. */
  x: number;
  y: number;
  author: string;
  color: string;
  width: number;
}

export interface BuildResult {
  shapes: Shape[];
  /** Null when the input made sense, otherwise what was wrong with it. */
  error: string | null;
}

export function build(structure: Structure, input: string, options: BuildOptions): BuildResult {
  const text = input.trim();
  if (!text) return { shapes: [], error: "Nothing to build — paste some values first." };

  switch (structure) {
    case "tree":
      return buildTree(text, options);
    case "list":
      return buildList(text, options);
    case "graph":
      return buildGraph(text, options);
    case "array":
      return buildArray(text, options, false);
    case "stack":
      return buildArray(text, options, true);
    case "matrix":
      return buildMatrix(text, options);
  }
}

/* ── Parsing ─────────────────────────────────────────────────────────────── */

/* Deliberately forgiving. People paste `[3,9,20]`, `3 9 20`, `3, 9, 20` and
   quoted JSON interchangeably, and refusing any of those would send them back
   to drawing circles. */
function parseValues(text: string): (string | null)[] {
  return text
    .replace(/^[[(]|[\])]$/g, "")
    .split(/[\s,]+/)
    .map((token) => token.replace(/^["']|["']$/g, "").trim())
    .filter((token) => token.length > 0)
    .map((token) => (/^(null|nil|none|#|_)$/i.test(token) ? null : token));
}

function parseRows(text: string): string[][] {
  // Either a bracketed matrix on one line, or one row per line.
  const inner = text.replace(/^\s*\[\s*\[/, "[").replace(/\]\s*\]\s*$/, "]");
  const chunks = inner.includes("[")
    ? (inner.match(/\[[^\]]*\]/g) ?? [])
    : text.split(/\r?\n/).filter((line) => line.trim());

  return chunks
    .map((chunk) => parseValues(chunk).map((value) => value ?? ""))
    .filter((row) => row.length > 0);
}

/* ── Binary tree ─────────────────────────────────────────────────────────── */

interface TreeNode {
  value: string;
  left: TreeNode | null;
  right: TreeNode | null;
  x: number;
  depth: number;
}

/* LeetCode's level-order format, where a null takes no children of its own.
   That is why this walks a queue rather than treating the array as a heap:
   in `[1,2,3,null,null,4]` the 4 is a child of 3, not of the first null. */
function buildTree(text: string, options: BuildOptions): BuildResult {
  const values = parseValues(text);
  const first = values[0];
  if (first === undefined || first === null) {
    return { shapes: [], error: "A tree needs a root value as its first entry." };
  }

  const root: TreeNode = { value: first, left: null, right: null, x: 0, depth: 0 };
  const queue: TreeNode[] = [root];
  let at = 1;
  let count = 1;

  while (queue.length && at < values.length) {
    const parent = queue.shift()!;
    for (const side of ["left", "right"] as const) {
      if (at >= values.length) break;
      const value = values[at];
      at += 1;
      // `== null` on purpose: a hole in the array and an explicit null both
      // mean "no child here".
      if (value == null) continue;
      const child: TreeNode = { value, left: null, right: null, x: 0, depth: parent.depth + 1 };
      parent[side] = child;
      queue.push(child);
      count += 1;
    }
  }

  if (count > 64) return { shapes: [], error: `That is ${count} nodes — more than the board can lay out readably.` };

  /* In-order x assignment: each node sits one slot right of everything in its
     left subtree. That is the classic tidy-tree trick, and it guarantees no
     two nodes overlap however lopsided the tree is. */
  let slot = 0;
  let depth = 0;
  (function assign(node: TreeNode | null): void {
    if (!node) return;
    assign(node.left);
    node.x = slot;
    slot += 1;
    depth = Math.max(depth, node.depth);
    assign(node.right);
  })(root);

  const gapX = NODE_R * 2.6;
  const gapY = NODE_R * 3.4;
  const shapes: Shape[] = [];
  const ids = new Map<TreeNode, string>();

  (function place(node: TreeNode | null): void {
    if (!node) return;
    const id = newId();
    ids.set(node, id);
    shapes.push({
      id,
      author: options.author,
      color: options.color,
      width: options.width,
      kind: "node",
      x: options.x + node.x * gapX,
      y: options.y + node.depth * gapY,
      label: node.value,
      r: NODE_R,
    } satisfies NodeShape);
    place(node.left);
    place(node.right);
  })(root);

  (function link(node: TreeNode | null): void {
    if (!node) return;
    for (const child of [node.left, node.right]) {
      if (!child) continue;
      shapes.push(edge(ids.get(node)!, ids.get(child)!, options, true));
      link(child);
    }
  })(root);

  return { shapes, error: null };
}

/* ── Linked list ─────────────────────────────────────────────────────────── */

function buildList(text: string, options: BuildOptions): BuildResult {
  const values = parseValues(text).map((value) => value ?? "∅");
  if (!values.length) return { shapes: [], error: "A list needs at least one value." };
  if (values.length > 40) return { shapes: [], error: `That is ${values.length} nodes — too many to lay out in a row.` };

  const gap = NODE_R * 3.2;
  const shapes: Shape[] = [];
  const ids = values.map(() => newId());

  values.forEach((value, index) => {
    shapes.push({
      id: ids[index]!,
      author: options.author,
      color: options.color,
      width: options.width,
      kind: "node",
      x: options.x + index * gap,
      y: options.y,
      label: value,
      r: NODE_R,
    } satisfies NodeShape);
    if (index > 0) shapes.push(edge(ids[index - 1]!, ids[index]!, options, true));
  });

  return { shapes, error: null };
}

/* ── Graph ───────────────────────────────────────────────────────────────── */

/* One edge per line. `a-b` is undirected, `a>b` directed, and a `:w` suffix
   carries a weight — close enough to how people write edge lists by hand that
   most pasted input just works. */
function buildGraph(text: string, options: BuildOptions): BuildResult {
  const order: string[] = [];
  const seen = new Set<string>();
  const links: { from: string; to: string; directed: boolean; weight?: string }[] = [];

  for (const line of text.split(/\r?\n/)) {
    const row = line.trim();
    if (!row) continue;

    const match = /^(.+?)\s*(->|=>|>|--|-|\s)\s*(.+?)\s*$/.exec(row);
    if (!match) continue;

    let to = match[3]!.trim();
    let weight: string | undefined;
    const weighted = /^(.*?)\s*[:=|]\s*(.+)$/.exec(to);
    if (weighted) {
      to = weighted[1]!.trim();
      weight = weighted[2]!.trim();
    }

    const from = match[1]!.trim();
    if (!from || !to) continue;

    for (const name of [from, to]) {
      if (!seen.has(name)) {
        seen.add(name);
        order.push(name);
      }
    }
    links.push({ from, to, directed: /[>]/.test(match[2]!), weight });
  }

  if (!order.length) return { shapes: [], error: "No edges found. Write one per line, like `1-2`." };
  if (order.length > 40) return { shapes: [], error: `That is ${order.length} nodes — too many to lay out readably.` };

  /* A ring. It is not the prettiest layout for every graph, but it never
     overlaps, it makes the degree of each node obvious, and it is trivial to
     drag into a better shape afterwards — which a force layout that keeps
     re-settling under you is not. */
  /* Size the ring from the chord between neighbours rather than from its
     circumference, so a four-node graph gets the same gap between rims as a
     twenty-node one. Dividing the circumference instead leaves small graphs
     cramped, which is exactly when the edges are most tangled. */
  const gap = NODE_R * 1.6;
  const chord = NODE_R * 2 + gap;
  const radius = Math.max(
    NODE_R * 2.2,
    chord / (2 * Math.sin(Math.PI / Math.max(3, order.length))),
  );
  const ids = new Map<string, string>();
  const shapes: Shape[] = [];

  order.forEach((name, index) => {
    const angle = (index / order.length) * Math.PI * 2 - Math.PI / 2;
    const id = newId();
    ids.set(name, id);
    shapes.push({
      id,
      author: options.author,
      color: options.color,
      width: options.width,
      kind: "node",
      x: options.x + radius + Math.cos(angle) * radius,
      y: options.y + radius + Math.sin(angle) * radius,
      label: name,
      r: NODE_R,
    } satisfies NodeShape);
  });

  // A second edge between the same pair gets bowed out, so neither hides.
  const pairs = new Map<string, number>();
  for (const link of links) {
    const key = [link.from, link.to].sort().join("\u0000");
    const seenBefore = pairs.get(key) ?? 0;
    pairs.set(key, seenBefore + 1);
    shapes.push({
      ...edge(ids.get(link.from)!, ids.get(link.to)!, options, link.directed),
      weight: link.weight,
      bow: seenBefore ? seenBefore * 22 : undefined,
    });
  }

  return { shapes, error: null };
}

/* ── Array, stack, matrix ────────────────────────────────────────────────── */

function buildArray(text: string, options: BuildOptions, vertical: boolean): BuildResult {
  const cells = parseValues(text).map((value) => value ?? "");
  if (!cells.length) return { shapes: [], error: "No values found." };
  if (cells.length > 40) return { shapes: [], error: `That is ${cells.length} cells — too many for one row.` };

  const shape: ArrayShape = {
    id: newId(),
    author: options.author,
    color: options.color,
    width: options.width,
    kind: "array",
    x: options.x,
    y: options.y,
    cells,
    cell: CELL,
    vertical: vertical || undefined,
  };
  return { shapes: [shape], error: null };
}

function buildMatrix(text: string, options: BuildOptions): BuildResult {
  const rows = parseRows(text);
  if (!rows.length) return { shapes: [], error: "No rows found." };

  const width = Math.max(...rows.map((row) => row.length));
  if (rows.length > 24 || width > 24) {
    return { shapes: [], error: `That is ${rows.length}×${width} — too large to lay out readably.` };
  }

  // Ragged input is padded, so the grid stays rectangular and the column rail
  // keeps meaning something.
  const padded = rows.map((row) => [...row, ...Array(width - row.length).fill("")]);

  const shape: MatrixShape = {
    id: newId(),
    author: options.author,
    color: options.color,
    width: options.width,
    kind: "matrix",
    x: options.x,
    y: options.y,
    rows: padded,
    cell: CELL,
  };
  return { shapes: [shape], error: null };
}

function edge(from: string, to: string, options: BuildOptions, directed: boolean): EdgeShape {
  return {
    id: newId(),
    author: options.author,
    color: options.color,
    width: options.width,
    kind: "edge",
    from,
    to,
    directed,
  };
}
