/* The whiteboard's data model.
 *
 * Shapes live in a Y.Map keyed by id, each value a JSON string. Keying by id
 * rather than holding one array is what makes concurrent drawing work: two
 * people adding shapes touch different keys, so there is nothing to merge, and
 * an erase is a key deletion that converges the same way.
 *
 * Coordinates are in a fixed logical board (BOARD_W × BOARD_H) rather than
 * screen pixels, so the same drawing lands in the same place for people with
 * different window sizes. The canvas maps that board onto the screen through a
 * pan/zoom viewport, which is a separate concern (see viewport.ts).
 *
 * Two families of shape live here:
 *
 *   Freehand — pen, rect, ellipse, arrow, text. What you would expect.
 *   Structured — node, edge, array. These carry meaning, not just pixels: an
 *     edge stores the *ids* of the nodes it joins rather than two endpoints,
 *     so moving a node re-routes its edges for free, and the traversal engine
 *     can read the drawing as an actual graph and walk it.
 */

export const BOARD_W = 1600;
export const BOARD_H = 1000;

/** Default radius of a graph node, in board units. */
export const NODE_R = 26;
/** Default size of one array cell, in board units. */
export const CELL_W = 56;
export const CELL_H = 46;

export type Tool =
  | "select"
  | "pen"
  | "rect"
  | "ellipse"
  | "arrow"
  | "text"
  | "eraser"
  | "node"
  | "edge"
  | "array";

interface Base {
  id: string;
  author: string;
  color: string;
  width: number;
}

export type NodeShape = Base & { kind: "node"; x: number; y: number; label: string; r: number };
export type EdgeShape = Base & {
  kind: "edge";
  from: string;
  to: string;
  directed: boolean;
  weight?: string;
};
export type ArrayShape = Base & { kind: "array"; x: number; y: number; cells: string[]; cell: number };

export type Shape =
  | (Base & { kind: "path"; points: number[] })
  | (Base & { kind: "rect"; x: number; y: number; w: number; h: number })
  | (Base & { kind: "ellipse"; x: number; y: number; w: number; h: number })
  | (Base & { kind: "arrow"; x1: number; y1: number; x2: number; y2: number })
  | (Base & { kind: "text"; x: number; y: number; text: string; size: number })
  | NodeShape
  | EdgeShape
  | ArrayShape;

/* Each ink has a dark-board value and a light-board one.
 *
 * A shape stores only the dark value, which acts as the canonical id of the
 * ink; every client renders it in the variant its own theme calls for. That
 * keeps the colour out of the synced data as a *rendering* decision, so two
 * people on opposite themes see a board that is legible for each of them
 * rather than one of them squinting at pale lime on white. */
export const PALETTE = [
  { name: "chalk", value: "#e8e8ee", light: "#1b1b20" },
  { name: "lime", value: "#cdfa50", light: "#4e7a00" },
  { name: "jade", value: "#6fd3a0", light: "#107a4e" },
  { name: "sky", value: "#8bb9f0", light: "#1f5fa8" },
  { name: "amber", value: "#f2b23c", light: "#8a5a00" },
  { name: "coral", value: "#ff6b5e", light: "#b7362a" },
  { name: "violet", value: "#c6a0f6", light: "#6239a8" },
] as const;

const LIGHT_INK = new Map(PALETTE.map((ink) => [ink.value.toLowerCase(), ink.light]));

/* Keys beginning with "~" hold board state that is not a shape (the playback
   head, for one). Reserving a prefix keeps that state in the same CRDT map —
   so it syncs with no extra plumbing — without the renderer trying to draw
   it. */
export const META_PREFIX = "~";

export function isShapeKey(key: string): boolean {
  return !key.startsWith(META_PREFIX);
}

export function newId(): string {
  // Enough entropy to never collide between two people drawing at once.
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

export function parseShape(raw: string): Shape | null {
  try {
    const shape = JSON.parse(raw) as Shape;
    return shape && typeof shape.kind === "string" ? shape : null;
  } catch {
    return null;
  }
}

/** Every shape on the board, with nodes indexed so edges can find their ends. */
export interface Scene {
  shapes: Shape[];
  nodes: Map<string, NodeShape>;
  /** Panel background, so a node can knock out the edges running beneath it. */
  surface: string;
  /** Dimmed foreground, for index rails and de-emphasised elements. */
  muted: string;
  /** Full-contrast foreground, used for every label on a shape. */
  ink: string;
  /** Whether the board is being painted on a light background. */
  light: boolean;
}

/** The theme's variant of a stored ink. Unknown colours pass through. */
function inkFor(color: string, scene: Scene): string {
  if (!scene.light) return color;
  return LIGHT_INK.get(color.toLowerCase()) ?? color;
}

export function buildScene(
  entries: Iterable<[string, string]>,
  surface: string,
  muted: string,
  ink: string,
  light: boolean,
): Scene {
  const shapes: Shape[] = [];
  const nodes = new Map<string, NodeShape>();

  for (const [key, raw] of entries) {
    if (!isShapeKey(key)) continue;
    const shape = parseShape(raw);
    if (!shape) continue;
    shapes.push(shape);
    if (shape.kind === "node") nodes.set(shape.id, shape);
  }

  /* Edges first, so they pass under the nodes they join rather than over the
     labels. Within each group the natural map order is kept. */
  shapes.sort((a, b) => rank(a) - rank(b));
  return { shapes, nodes, surface, muted, ink, light };
}

function rank(shape: Shape): number {
  if (shape.kind === "edge") return 0;
  if (shape.kind === "node" || shape.kind === "array") return 2;
  return 1;
}

/* ── Highlighting, used by playback ──────────────────────────────────────── */

export type NodeState = "idle" | "frontier" | "visiting" | "visited";

export interface Highlight {
  nodes: Map<string, NodeState>;
  /** Array cell indices to mark, keyed by the array shape's id. */
  cells: Map<string, Map<number, NodeState>>;
}

export const NO_HIGHLIGHT: Highlight = { nodes: new Map(), cells: new Map() };

const STATE_COLOR: Record<Exclude<NodeState, "idle">, string> = {
  frontier: "#8bb9f0",
  visiting: "#cdfa50",
  visited: "#6fd3a0",
};

function stateColor(state: Exclude<NodeState, "idle">, scene: Scene): string {
  return inkFor(STATE_COLOR[state], scene);
}

/* ── Drawing ─────────────────────────────────────────────────────────────── */

export function drawShape(
  ctx: CanvasRenderingContext2D,
  shape: Shape,
  scene: Scene,
  highlight: Highlight = NO_HIGHLIGHT,
): void {
  const color = inkFor(shape.color, scene);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = shape.width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.setLineDash([]);

  switch (shape.kind) {
    case "path": {
      const { points } = shape;
      if (points.length < 4) {
        // A single tap still deserves a visible dot.
        if (points.length === 2) {
          ctx.beginPath();
          ctx.arc(points[0]!, points[1]!, shape.width / 2, 0, Math.PI * 2);
          ctx.fill();
        }
        return;
      }
      ctx.beginPath();
      ctx.moveTo(points[0]!, points[1]!);
      // Quadratic smoothing through midpoints: freehand strokes read as drawn
      // rather than as a chain of straight segments.
      for (let i = 2; i < points.length - 2; i += 2) {
        const midX = (points[i]! + points[i + 2]!) / 2;
        const midY = (points[i + 1]! + points[i + 3]!) / 2;
        ctx.quadraticCurveTo(points[i]!, points[i + 1]!, midX, midY);
      }
      ctx.lineTo(points[points.length - 2]!, points[points.length - 1]!);
      ctx.stroke();
      return;
    }

    case "rect":
      ctx.beginPath();
      ctx.rect(shape.x, shape.y, shape.w, shape.h);
      ctx.stroke();
      return;

    case "ellipse":
      ctx.beginPath();
      ctx.ellipse(
        shape.x + shape.w / 2,
        shape.y + shape.h / 2,
        Math.abs(shape.w / 2),
        Math.abs(shape.h / 2),
        0,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
      return;

    case "arrow":
      drawArrow(ctx, shape.x1, shape.y1, shape.x2, shape.y2, shape.width, true);
      return;

    case "text":
      ctx.font = `500 ${shape.size}px "JetBrains Mono", ui-monospace, monospace`;
      ctx.textBaseline = "top";
      shape.text.split("\n").forEach((line, index) => {
        ctx.fillText(line, shape.x, shape.y + index * shape.size * 1.4);
      });
      return;

    case "edge":
      drawEdge(ctx, shape, scene, highlight);
      return;

    case "node":
      drawNode(ctx, shape, scene, highlight.nodes.get(shape.id) ?? "idle");
      return;

    case "array":
      drawArray(ctx, shape, scene, highlight.cells.get(shape.id));
      return;
  }
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width: number,
  head: boolean,
): void {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  if (!head) return;
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const size = Math.max(10, width * 4);
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - size * Math.cos(angle - Math.PI / 7), y2 - size * Math.sin(angle - Math.PI / 7));
  ctx.lineTo(x2 - size * Math.cos(angle + Math.PI / 7), y2 - size * Math.sin(angle + Math.PI / 7));
  ctx.closePath();
  ctx.fill();
}

/* An edge is drawn between the *rims* of its two nodes rather than their
   centres, so the arrowhead lands on the circle instead of disappearing
   underneath it. An edge whose nodes have been erased draws nothing. */
function drawEdge(
  ctx: CanvasRenderingContext2D,
  edge: EdgeShape,
  scene: Scene,
  highlight: Highlight,
): void {
  const a = scene.nodes.get(edge.from);
  const b = scene.nodes.get(edge.to);
  if (!a || !b) return;

  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (length < 1) return;

  const ux = dx / length;
  const uy = dy / length;
  const x1 = a.x + ux * a.r;
  const y1 = a.y + uy * a.r;
  const x2 = b.x - ux * b.r;
  const y2 = b.y - uy * b.r;

  // An edge between two nodes the traversal has already crossed is drawn in
  // the visited colour, so the path taken stays legible after the fact.
  const from = highlight.nodes.get(edge.from);
  const to = highlight.nodes.get(edge.to);
  const walked =
    from && to && from !== "idle" && to !== "idle" && (to === "visiting" || to === "visited");
  if (walked) {
    ctx.strokeStyle = to === "visiting" ? stateColor("visiting", scene) : stateColor("visited", scene);
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = edge.width + 1;
  }

  drawArrow(ctx, x1, y1, x2, y2, edge.width, edge.directed);

  if (edge.weight) {
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    ctx.font = `500 15px "JetBrains Mono", ui-monospace, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    // Knock a hole in the line so the weight stays readable on top of it.
    ctx.fillStyle = scene.surface;
    const w = ctx.measureText(edge.weight).width + 8;
    ctx.fillRect(mx - w / 2, my - 10, w, 20);
    ctx.fillStyle = scene.muted;
    ctx.fillText(edge.weight, mx, my);
    ctx.textAlign = "start";
  }
}

function drawNode(
  ctx: CanvasRenderingContext2D,
  node: NodeShape,
  scene: Scene,
  state: NodeState,
): void {
  const accent = state === "idle" ? inkFor(node.color, scene) : stateColor(state, scene);

  // A visiting node gets a halo, which is what the eye tracks during playback.
  if (state === "visiting") {
    ctx.beginPath();
    ctx.arc(node.x, node.y, node.r + 9, 0, Math.PI * 2);
    ctx.fillStyle = withAlpha(accent, 0.18);
    ctx.fill();
  }

  // Fill with the panel colour first so edges do not show through the circle.
  ctx.beginPath();
  ctx.arc(node.x, node.y, node.r, 0, Math.PI * 2);
  ctx.fillStyle = state === "visited" ? withAlpha(accent, 0.12) : scene.surface;
  ctx.fill();

  ctx.strokeStyle = accent;
  ctx.lineWidth = state === "visiting" ? node.width + 1.5 : node.width;
  ctx.setLineDash(state === "frontier" ? [5, 4] : []);
  ctx.stroke();
  ctx.setLineDash([]);

  // The label takes the foreground colour rather than the ink: a lime label
  // inside a lime ring is low-contrast on either theme, and the ring already
  // carries the colour.
  ctx.fillStyle = scene.ink;
  ctx.font = `600 ${Math.round(node.r * 0.82)}px "JetBrains Mono", ui-monospace, monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(trim(node.label, 4), node.x, node.y + 1);
  ctx.textAlign = "start";
}

function drawArray(
  ctx: CanvasRenderingContext2D,
  array: ArrayShape,
  scene: Scene,
  marks: Map<number, NodeState> | undefined,
): void {
  const w = array.cell;
  const h = Math.round(w * (CELL_H / CELL_W));

  array.cells.forEach((value, index) => {
    const x = array.x + index * w;
    const state = marks?.get(index) ?? "idle";
    const accent = state === "idle" ? inkFor(array.color, scene) : stateColor(state, scene);

    ctx.beginPath();
    ctx.rect(x, array.y, w, h);
    ctx.fillStyle = state === "idle" ? scene.surface : withAlpha(accent, 0.16);
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = state === "visiting" ? array.width + 1.5 : array.width;
    ctx.stroke();

    ctx.fillStyle = scene.ink;
    ctx.font = `600 ${Math.round(w * 0.34)}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(trim(value, 5), x + w / 2, array.y + h / 2);

    // Index rail underneath, the way you would label it on a real whiteboard.
    ctx.fillStyle = scene.muted;
    ctx.font = `500 ${Math.round(w * 0.22)}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.fillText(String(index), x + w / 2, array.y + h + w * 0.2);
  });

  ctx.textAlign = "start";
}

function trim(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** #rrggbb → rgba(), for halos and soft fills. */
function withAlpha(hex: string, alpha: number): string {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return hex;
  const n = parseInt(match[1]!, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/* ── Hit testing ─────────────────────────────────────────────────────────── */

/** Does this shape sit under the point? Used by the eraser and by select. */
export function hitTest(shape: Shape, x: number, y: number, radius: number, scene?: Scene): boolean {
  switch (shape.kind) {
    case "path": {
      const { points } = shape;
      for (let i = 0; i < points.length - 2; i += 2) {
        if (
          distanceToSegment(x, y, points[i]!, points[i + 1]!, points[i + 2]!, points[i + 3]!) <=
          radius + shape.width
        ) {
          return true;
        }
      }
      return points.length === 2
        ? Math.hypot(x - points[0]!, y - points[1]!) <= radius + shape.width
        : false;
    }

    case "arrow":
      return distanceToSegment(x, y, shape.x1, shape.y1, shape.x2, shape.y2) <= radius + shape.width;

    case "rect":
    case "ellipse": {
      // Erase on the outline, not the interior: these shapes are unfilled, so
      // dragging across the middle of a box should not delete it.
      const left = Math.min(shape.x, shape.x + shape.w);
      const right = Math.max(shape.x, shape.x + shape.w);
      const top = Math.min(shape.y, shape.y + shape.h);
      const bottom = Math.max(shape.y, shape.y + shape.h);
      const near = radius + shape.width + 2;

      const insideOuter = x >= left - near && x <= right + near && y >= top - near && y <= bottom + near;
      const insideInner = x > left + near && x < right - near && y > top + near && y < bottom - near;
      return insideOuter && !insideInner;
    }

    case "text": {
      const lines = shape.text.split("\n");
      const width = Math.max(...lines.map((line) => line.length)) * shape.size * 0.6;
      const height = lines.length * shape.size * 1.4;
      return (
        x >= shape.x - radius &&
        x <= shape.x + width + radius &&
        y >= shape.y - radius &&
        y <= shape.y + height + radius
      );
    }

    // A node is solid: anywhere inside the circle counts, because it reads as
    // an object rather than an outline.
    case "node":
      return Math.hypot(x - shape.x, y - shape.y) <= shape.r + radius;

    case "edge": {
      const a = scene?.nodes.get(shape.from);
      const b = scene?.nodes.get(shape.to);
      if (!a || !b) return false;
      return distanceToSegment(x, y, a.x, a.y, b.x, b.y) <= radius + shape.width + 2;
    }

    case "array": {
      const w = shape.cell;
      const h = Math.round(w * (CELL_H / CELL_W));
      return (
        x >= shape.x - radius &&
        x <= shape.x + w * shape.cells.length + radius &&
        y >= shape.y - radius &&
        y <= shape.y + h + radius
      );
    }
  }
}

/** Which array cell is under the point, or -1. */
export function cellAt(array: ArrayShape, x: number, y: number): number {
  const w = array.cell;
  const h = Math.round(w * (CELL_H / CELL_W));
  if (y < array.y || y > array.y + h) return -1;
  const index = Math.floor((x - array.x) / w);
  return index >= 0 && index < array.cells.length ? index : -1;
}

/** Move a shape by a delta. Edges follow their nodes, so they never move. */
export function translate(shape: Shape, dx: number, dy: number): Shape {
  switch (shape.kind) {
    case "path":
      return { ...shape, points: shape.points.map((v, i) => (i % 2 === 0 ? v + dx : v + dy)) };
    case "arrow":
      return { ...shape, x1: shape.x1 + dx, y1: shape.y1 + dy, x2: shape.x2 + dx, y2: shape.y2 + dy };
    case "edge":
      return shape;
    default:
      return { ...shape, x: shape.x + dx, y: shape.y + dy };
  }
}

function distanceToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(px - x1, py - y1);

  // Project the point onto the segment, clamped to its ends.
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lengthSquared));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
