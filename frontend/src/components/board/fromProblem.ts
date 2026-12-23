/* Laying out a problem on the board, before anyone has drawn anything.
 *
 * The board already knows how to draw a tree, a grid, a DP table and the rest,
 * given the notation for one. The gap it leaves is that you have to go and
 * find that notation, decide which structure to ask for, and type it in --
 * which is work you do *instead of* thinking about the problem, at the exact
 * moment you most want to be thinking about the problem.
 *
 * This reads the problem's own worked example and lays it out: the input as
 * the structure it actually is, a frequency table or a DP grid when the tags
 * say the problem wants one, and a note of what you are being asked to find.
 * It is a first draft to argue with, not an answer -- the point is to start
 * from a picture of the real input rather than from an empty canvas.
 */

import type { Problem } from "../../lib/types";
import { build, type Structure } from "./builders";
import { newId, NOTE_H, NOTE_W, PALETTE, shapeBounds, type Shape } from "./shapes";

/** One part of the diagram: a structure, its input, and what to call it. */
export interface DiagramPiece {
  structure: Structure;
  input: string;
  caption: string;
}

export interface Plan {
  pieces: DiagramPiece[];
  /** The arguments that are single values, which no structure can show. */
  note: string | null;
  /** Why there is nothing to draw, when there is nothing to draw. */
  reason: string | null;
}

/* Gap between stacked parts, in board units. */
const GAP = 46;

/* Structures that already draw a heading of their own. */
const SELF_LABELLING = new Set<Structure>(["dp", "calls", "map"]);

/* ── Reading the worked example ──────────────────────────────────────────── */

/** The parameter names of the Python method, in order. */
function parameterNames(problem: Problem): string[] {
  const python = problem.code_snippets.find(
    (snippet) => snippet.langSlug === "python3" || snippet.langSlug === "python",
  );
  const match = /def\s+\w+\s*\(\s*self\s*,\s*([^)]*)\)/.exec(python?.code ?? "");
  if (!match) return [];

  return splitTop(match[1] ?? "")
    .map((part) => (part.split(":")[0] ?? "").split("=")[0]!.trim())
    .filter(Boolean);
}

/** Split on commas that are not inside brackets. */
function splitTop(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of text) {
    if ("([{<".includes(ch)) depth++;
    else if (")]}>".includes(ch)) depth--;
    if (ch === "," && depth === 0) {
      out.push(current);
      current = "";
    } else current += ch;
  }
  if (current.trim()) out.push(current);
  return out;
}

/** The first worked example's arguments, one raw string each.
 *
 *  LeetCode writes every value on its own line and runs the cases together,
 *  so the first case is simply the first `count` lines. */
function firstCase(problem: Problem, count: number): string[] {
  const lines = problem.example_testcases.split("\n").map((line) => line.trim());
  return count > 0 ? lines.slice(0, count) : lines.slice(0, 1);
}

/* ── What each value is ──────────────────────────────────────────────────── */

type Shape2 = "nested" | "flat" | "string" | "scalar";

function shapeOf(raw: string): Shape2 {
  const text = raw.trim();
  if (text.startsWith("[[")) return "nested";
  if (text.startsWith("[")) return "flat";
  if (text.startsWith('"') || text.startsWith("'")) return "string";
  return "scalar";
}

function unquote(raw: string): string {
  const text = raw.trim();
  return /^["'].*["']$/.test(text) ? text.slice(1, -1) : text;
}

/** Does this flat list carry the nulls that mean a serialised tree? */
function looksSerialised(raw: string): boolean {
  return /\bnull\b/.test(raw);
}

/** Is every row a pair, as an edge list is? */
function looksLikeEdges(raw: string): boolean {
  try {
    const rows = JSON.parse(raw);
    return (
      Array.isArray(rows) &&
      rows.length > 0 &&
      rows.every((row: unknown) => Array.isArray(row) && row.length === 2)
    );
  } catch {
    return false;
  }
}

/** Turn `[[0,1],[1,2]]` into the one-edge-per-line form the builder wants. */
function toEdgeLines(raw: string): string {
  try {
    const rows = JSON.parse(raw) as [unknown, unknown][];
    return rows.map(([a, b]) => `${a}-${b}`).join("\n");
  } catch {
    return raw;
  }
}

/* ── Planning ────────────────────────────────────────────────────────────── */

export function planDiagram(problem: Problem): Plan {
  const tags = new Set(problem.topic_tags.map((tag) => tag.name));
  const names = parameterNames(problem);
  const args = firstCase(problem, names.length);

  if (!args.length || args.every((value) => !value)) {
    return {
      pieces: [],
      note: null,
      reason: "This problem publishes no worked example to draw.",
    };
  }

  const pieces: DiagramPiece[] = [];
  const scalars: string[] = [];
  const strings: string[] = [];

  args.forEach((raw, index) => {
    const name = names[index] ?? `arg${index + 1}`;
    if (!raw) return;

    switch (shapeOf(raw)) {
      case "nested":
        if (looksLikeEdges(raw) && (tags.has("Graph") || tags.has("Union Find") || tags.has("Topological Sort"))) {
          pieces.push({ structure: "graph", input: toEdgeLines(raw), caption: name });
        } else {
          pieces.push({ structure: "matrix", input: raw, caption: name });
        }
        break;

      case "flat":
        if (looksSerialised(raw) && (tags.has("Binary Tree") || tags.has("Tree") || tags.has("Binary Search Tree"))) {
          pieces.push({ structure: "tree", input: raw, caption: name });
        } else if (tags.has("Linked List")) {
          pieces.push({ structure: "list", input: raw, caption: name });
        } else if (tags.has("Stack") || tags.has("Monotonic Stack") || tags.has("Queue")) {
          pieces.push({ structure: "stack", input: raw, caption: name });
        } else {
          pieces.push({ structure: "array", input: raw, caption: name });
        }
        break;

      case "string": {
        // A string is worth drawing as its characters, because the indices are
        // the thing you point at when you talk about two pointers or a window.
        const text = unquote(raw);
        strings.push(text);
        if (text.length > 0 && text.length <= 24) {
          pieces.push({
            structure: "array",
            input: JSON.stringify([...text]),
            caption: name,
          });
        } else {
          scalars.push(`${name} = ${raw}`);
        }
        break;
      }

      default:
        scalars.push(`${name} = ${raw}`);
    }
  });

  // Two strings and a DP tag is the classic edit-distance shape, and the table
  // is the whole problem.
  if (strings.length === 2 && (tags.has("Dynamic Programming") || tags.has("String"))) {
    pieces.push({
      structure: "dp",
      input: `${strings[0]}\n${strings[1]}`,
      caption: "dp",
    });
  }

  // A counting problem wants somewhere to count.
  if (tags.has("Hash Table") || tags.has("Counting")) {
    const source = args.find((raw) => shapeOf(raw) === "flat");
    const keys = source ? flatValues(source).slice(0, 8) : [];
    if (keys.length) {
      pieces.push({ structure: "map", input: keys.join("\n"), caption: "seen" });
    }
  }

  // A recursive problem wants somewhere to trace the calls.
  if (tags.has("Recursion") || tags.has("Backtracking") || tags.has("Depth-First Search")) {
    const method = methodName(problem);
    pieces.push({
      structure: "calls",
      input: [`${method}(…)`, `${method}(…)`, `${method}(…) -> ?`].join("\n"),
      caption: "calls",
    });
  }

  // A single value has no shape to draw, but `target = 9` is still half the
  // problem, so it goes on a note rather than being dropped.
  const note = scalars.length
    ? [problem.title, "", ...scalars].join("\n")
    : problem.title;

  if (!pieces.length) {
    return {
      pieces: [],
      note: null,
      reason: "This problem's example is a single value, so there is no structure to lay out.",
    };
  }

  return { pieces, note, reason: null };
}

/** The values of a flat list, as text, for seeding a frequency table. */
function flatValues(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((value) => String(value)) : [];
  } catch {
    return [];
  }
}

function methodName(problem: Problem): string {
  const python = problem.code_snippets.find(
    (snippet) => snippet.langSlug === "python3" || snippet.langSlug === "python",
  );
  return /def\s+(\w+)\s*\(/.exec(python?.code ?? "")?.[1] ?? "solve";
}

/* ── Building ────────────────────────────────────────────────────────────── */

export interface DiagramOptions {
  x: number;
  y: number;
  author: string;
  width: number;
}

/** Build every part of the plan, stacked down the board and never overlapping.
 *
 *  Each part is built where the previous one ended, which is why the parts are
 *  measured as they go: a tree's height depends on the tree. */
export function buildDiagram(plan: Plan, options: DiagramOptions): Shape[] {
  const shapes: Shape[] = [];
  let y = options.y;

  /* The note and the badge sit in a column to the left of the structures:
     what you were given, and what it is going to cost. The badge starts empty
     because deciding the complexity is the exercise, not the input. */
  if (plan.note) {
    shapes.push({
      id: newId(),
      kind: "note",
      author: options.author,
      color: PALETTE[0]!.value,
      width: options.width,
      x: options.x - NOTE_W - 40,
      y: options.y,
      w: NOTE_W,
      h: NOTE_H,
      text: plan.note,
    });
    shapes.push({
      id: newId(),
      kind: "badge",
      author: options.author,
      color: PALETTE[0]!.value,
      width: options.width,
      x: options.x - NOTE_W - 40,
      y: options.y + NOTE_H + 20,
      time: "?",
      space: "?",
    });
  }

  plan.pieces.forEach((piece, index) => {
    const colour = PALETTE[(index + 1) % PALETTE.length]!.value;
    const result = build(piece.structure, piece.input, {
      x: options.x,
      y,
      author: options.author,
      color: colour,
      width: options.width,
    });
    if (result.error || !result.shapes.length) return;

    const bounds = shapeBounds(result.shapes);
    if (!bounds) return;

    // A caption, so a row of numbers says which argument it is. The DP table,
    // the call stack and the hash map draw their own heading, so captioning
    // those would just print the word twice.
    if (!SELF_LABELLING.has(piece.structure)) shapes.push({
      id: newId(),
      kind: "text",
      author: options.author,
      color: colour,
      width: options.width,
      x: options.x,
      y: bounds.y - 26,
      text: piece.caption,
      size: 15,
    });

    shapes.push(...result.shapes);
    y = bounds.y + bounds.h + GAP;
  });

  return shapes;
}
