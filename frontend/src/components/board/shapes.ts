/* The whiteboard's data model.
 *
 * Shapes live in a Y.Map keyed by id, each value a JSON string. Keying by id
 * rather than holding one array is what makes concurrent drawing work: two
 * people adding shapes touch different keys, so there is nothing to merge, and
 * an erase is a key deletion that converges the same way.
 *
 * Coordinates are in a fixed logical board rather than screen pixels, so the
 * same drawing lands in the same place for people with different window sizes.
 * The canvas maps that board onto the screen through a pan/zoom viewport.
 *
 * Two families of shape live here:
 *
 *   Freehand — pen, rect, ellipse, arrow, text. What you would expect.
 *   Structured — node, edge, array, matrix, pointer. These carry meaning, not
 *     just pixels: an edge stores the *ids* of the nodes it joins rather than
 *     two endpoints, so moving a node re-routes its edges for free, and a
 *     pointer stores the cell it marks rather than a position, so it follows
 *     the array it belongs to.
 *
 *   Reasoning aids — dp (a matrix with labelled axes), frames, table, note,
 *     badge. These exist because the four things people actually draw while
 *     taking a problem apart are a DP table, a call stack, a key-to-value map
 *     and a note to themselves about why. Each was previously a dozen
 *     rectangles and a lot of patience.
 *
 * Structured shapes are mostly not drawn by hand. builders.ts turns the
 * notation a problem already gives you — `[3,9,20,null,null,15,7]`, an edge
 * list, a matrix — into laid-out shapes in one go. Drawing a ten-node tree
 * circle by circle is slower than paper, which defeats the point.
 */

export const BOARD_W = 1600;
export const BOARD_H = 1000;

/** Default radius of a graph node, in board units. */
export const NODE_R = 24;
/** Default side of one array or matrix cell, in board units. */
export const CELL = 52;

/** A sticky note's default footprint. Roughly a real 3x3 pad's proportions. */
export const NOTE_W = 210;
export const NOTE_H = 150;

/** Height of one call-stack frame and one table row. */
export const FRAME_H = 34;
export const ROW_H = 30;

/** Default width of a call-stack frame and of one table column. */
export const FRAME_W = 180;
export const COL_W = 110;

export type Tool =
  | "select"
  | "node"
  | "edge"
  | "pointer"
  | "mark"
  | "pen"
  | "rect"
  | "ellipse"
  | "arrow"
  | "text"
  | "note"
  | "badge"
  | "eraser";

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
  /** Curve offset, so two edges between the same pair stay apart. */
  bow?: number;
};

export type ArrayShape = Base & {
  kind: "array";
  x: number;
  y: number;
  cells: string[];
  cell: number;
  /** Stacked downward instead of left to right — a stack rather than a row. */
  vertical?: boolean;
  /** Shown above the structure, e.g. "nums" or "stack". */
  title?: string;
  /** Cell index (as a string) to the colour it is shaded with. */
  fills?: Record<string, string>;
};

export type MatrixShape = Base & {
  kind: "matrix";
  x: number;
  y: number;
  rows: string[][];
  cell: number;
  title?: string;
  /** "row,col" to the colour that cell is shaded with. */
  fills?: Record<string, string>;
  /* Axis labels are what turn a matrix into a DP table. The numeric rails are
     still drawn underneath them, because in a DP table the index and the
     character at that index are different things and confusing the two is the
     single most common way these go wrong. */
  rowLabels?: string[];
  colLabels?: string[];
};

/** A call stack, or any trace of nested calls: one box per frame.
 *
 *  Index 0 is the *first* call, so it is drawn at the bottom and the stack
 *  grows upward, which is the way everyone draws it and the opposite of the
 *  way an array is numbered. */
export type FramesShape = Base & {
  kind: "frames";
  x: number;
  y: number;
  w: number;
  /** label is the call, ret is what it gave back once it is known. */
  frames: { label: string; ret?: string }[];
  title?: string;
  /** Frame indices (as strings) to the colour they are shaded with. */
  fills?: Record<string, string>;
};

/** A key-to-value table: a hash map, a frequency count, a memo. */
export type TableShape = Base & {
  kind: "table";
  x: number;
  y: number;
  cols: string[];
  rows: string[][];
  colw: number;
  title?: string;
  /** "row,col" to the colour that cell is shaded with. */
  fills?: Record<string, string>;
};

/** A sticky note. Where the reasoning goes that the drawing cannot hold. */
export type NoteShape = Base & {
  kind: "note";
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
};

/** The complexity you have talked yourself into, parked on the board. */
export type BadgeShape = Base & {
  kind: "badge";
  x: number;
  y: number;
  time: string;
  space: string;
};

/** A labelled marker on one cell of an array or matrix — i, j, left, slow. */
export type PointerShape = Base & {
  kind: "pointer";
  target: string;
  index: number;
  row?: number;
  label: string;
};

export type Shape =
  | (Base & { kind: "path"; points: number[] })
  | (Base & { kind: "rect"; x: number; y: number; w: number; h: number })
  | (Base & { kind: "ellipse"; x: number; y: number; w: number; h: number })
  | (Base & { kind: "arrow"; x1: number; y1: number; x2: number; y2: number })
  | (Base & { kind: "text"; x: number; y: number; text: string; size: number })
  | NodeShape
  | EdgeShape
  | ArrayShape
  | MatrixShape
  | PointerShape
  | FramesShape
  | TableShape
  | NoteShape
  | BadgeShape;

/** Anything whose cells a pointer can mark or the mark tool can shade. */
export type GridShape = ArrayShape | MatrixShape;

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

/* Keys beginning with "~" hold board state that is not a shape. Nothing writes
   one today, but older boards may still carry one, and reserving the prefix
   keeps the renderer from trying to parse it. */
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

/** Every shape on the board, indexed so references can be resolved. */
export interface Scene {
  shapes: Shape[];
  nodes: Map<string, NodeShape>;
  grids: Map<string, GridShape>;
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
  const grids = new Map<string, GridShape>();

  for (const [key, raw] of entries) {
    if (!isShapeKey(key)) continue;
    const shape = parseShape(raw);
    if (!shape) continue;
    shapes.push(shape);
    if (shape.kind === "node") nodes.set(shape.id, shape);
    if (shape.kind === "array" || shape.kind === "matrix") grids.set(shape.id, shape);
  }

  /* Edges first, so they pass under the nodes they join rather than over the
     labels; pointers last, so they sit on top of the cells they mark. */
  shapes.sort((a, b) => rank(a) - rank(b));
  return { shapes, nodes, grids, surface, muted, ink, light };
}

function rank(shape: Shape): number {
  if (shape.kind === "edge") return 0;
  if (shape.kind === "node" || shape.kind === "array" || shape.kind === "matrix") return 2;
  if (shape.kind === "frames" || shape.kind === "table") return 2;
  if (shape.kind === "pointer") return 3;
  // Notes and badges are annotations laid over the work, so they go on top.
  if (shape.kind === "note" || shape.kind === "badge") return 4;
  return 1;
}

/* ── Geometry of cells ───────────────────────────────────────────────────── */

/** Top-left corner of one cell, in board coordinates. */
export function cellOrigin(grid: GridShape, index: number, row = 0): { x: number; y: number } {
  if (grid.kind === "matrix") {
    return { x: grid.x + index * grid.cell, y: grid.y + row * grid.cell };
  }
  return grid.vertical
    ? { x: grid.x, y: grid.y + index * grid.cell }
    : { x: grid.x + index * grid.cell, y: grid.y };
}

export function gridSize(grid: GridShape): { w: number; h: number } {
  if (grid.kind === "matrix") {
    const cols = Math.max(1, ...grid.rows.map((row) => row.length));
    return { w: cols * grid.cell, h: grid.rows.length * grid.cell };
  }
  return grid.vertical
    ? { w: grid.cell, h: grid.cells.length * grid.cell }
    : { w: grid.cells.length * grid.cell, h: grid.cell };
}

/** Which cell is under the point, or null. */
export function cellAt(
  grid: GridShape,
  x: number,
  y: number,
): { index: number; row: number } | null {
  const col = Math.floor((x - grid.x) / grid.cell);
  const line = Math.floor((y - grid.y) / grid.cell);

  if (grid.kind === "matrix") {
    if (line < 0 || line >= grid.rows.length) return null;
    const width = Math.max(1, ...grid.rows.map((row) => row.length));
    if (col < 0 || col >= width) return null;
    return { index: col, row: line };
  }

  const index = grid.vertical ? line : col;
  const across = grid.vertical ? col : line;
  if (across !== 0) return null;
  if (index < 0 || index >= grid.cells.length) return null;
  return { index, row: 0 };
}

/** The key a fill is stored under, matching cellKey's two shapes. */
export function fillKey(grid: GridShape, index: number, row: number): string {
  return grid.kind === "matrix" ? `${row},${index}` : String(index);
}

export function cellText(grid: GridShape, index: number, row: number): string {
  return grid.kind === "matrix" ? (grid.rows[row]?.[index] ?? "") : (grid.cells[index] ?? "");
}

export function withCellText(grid: GridShape, index: number, row: number, text: string): GridShape {
  if (grid.kind === "matrix") {
    const rows = grid.rows.map((line, r) =>
      r === row ? line.map((value, c) => (c === index ? text : value)) : line,
    );
    return { ...grid, rows };
  }
  return { ...grid, cells: grid.cells.map((value, i) => (i === index ? text : value)) };
}

/* ── Drawing ─────────────────────────────────────────────────────────────── */

export function drawShape(ctx: CanvasRenderingContext2D, shape: Shape, scene: Scene): void {
  const color = inkFor(shape.color, scene);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = shape.width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.setLineDash([]);
  ctx.textAlign = "start";
  ctx.textBaseline = "alphabetic";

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
      ctx.font = label(shape.size);
      ctx.textBaseline = "top";
      shape.text.split("\n").forEach((line, index) => {
        ctx.fillText(line, shape.x, shape.y + index * shape.size * 1.4);
      });
      return;

    case "edge":
      drawEdge(ctx, shape, scene, color);
      return;

    case "node":
      drawNode(ctx, shape, scene, color);
      return;

    case "array":
    case "matrix":
      drawGrid(ctx, shape, scene, color);
      return;

    case "pointer":
      drawPointer(ctx, shape, scene, color);
      return;

    case "frames":
      drawFrames(ctx, shape, scene, color);
      return;

    case "table":
      drawTable(ctx, shape, scene, color);
      return;

    case "note":
      drawNote(ctx, shape, scene, color);
      return;

    case "badge":
      drawBadge(ctx, shape, scene, color);
      return;
  }
}

/** Footprint of the shapes that have one, for hit testing and layout. */
export function framesSize(frames: FramesShape): { w: number; h: number } {
  return { w: frames.w, h: Math.max(1, frames.frames.length) * FRAME_H };
}

export function tableSize(table: TableShape): { w: number; h: number } {
  const cols = Math.max(1, table.cols.length, ...table.rows.map((row) => row.length));
  return { w: cols * table.colw, h: (table.rows.length + 1) * ROW_H };
}

/** Lays text out inside a width, breaking on words and then, if a single word
 *  is still too long, mid-word. Returns the lines. */
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    if (!paragraph) {
      lines.push("");
      continue;
    }
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= max) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      // A single unbreakable token — a long identifier, usually.
      let rest = word;
      while (ctx.measureText(rest).width > max && rest.length > 1) {
        let cut = rest.length;
        while (cut > 1 && ctx.measureText(rest.slice(0, cut)).width > max) cut -= 1;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    }
    if (line) lines.push(line);
  }
  return lines;
}

function drawFrames(
  ctx: CanvasRenderingContext2D,
  frames: FramesShape,
  scene: Scene,
  color: string,
): void {
  const count = Math.max(1, frames.frames.length);
  const { h } = framesSize(frames);

  frames.frames.forEach((frame, index) => {
    // Bottom-up: frame 0 is the oldest call and sits at the base.
    const top = frames.y + h - (index + 1) * FRAME_H;
    const fill = frames.fills?.[String(index)];
    const isTop = index === count - 1;

    ctx.beginPath();
    ctx.rect(frames.x, top, frames.w, FRAME_H);
    ctx.fillStyle = fill
      ? withAlpha(inkFor(fill, scene), scene.light ? 0.22 : 0.26)
      : scene.surface;
    ctx.fill();
    ctx.strokeStyle = fill ? inkFor(fill, scene) : color;
    // The frame currently executing is the one you are reasoning about, so it
    // carries a heavier edge than the ones waiting underneath it.
    ctx.lineWidth = isTop ? frames.width + 1 : frames.width;
    ctx.stroke();

    ctx.fillStyle = scene.ink;
    ctx.font = label(13, isTop ? 700 : 500);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(trim(frame.label, 18), frames.x + 9, top + FRAME_H / 2);

    if (frame.ret !== undefined && frame.ret !== "") {
      ctx.fillStyle = scene.muted;
      ctx.font = label(12);
      ctx.textAlign = "right";
      ctx.fillText(`→ ${trim(frame.ret, 8)}`, frames.x + frames.w - 9, top + FRAME_H / 2);
    }
  });

  if (frames.title) {
    ctx.fillStyle = scene.muted;
    ctx.font = label(13, 600);
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    ctx.fillText(frames.title, frames.x, frames.y - 8);
  }

  ctx.textAlign = "start";
  ctx.textBaseline = "alphabetic";
}

function drawTable(
  ctx: CanvasRenderingContext2D,
  table: TableShape,
  scene: Scene,
  color: string,
): void {
  const cols = Math.max(1, table.cols.length, ...table.rows.map((row) => row.length));
  const { w } = tableSize(table);

  // Header.
  ctx.beginPath();
  ctx.rect(table.x, table.y, w, ROW_H);
  ctx.fillStyle = withAlpha(color, scene.light ? 0.14 : 0.16);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = table.width;
  ctx.stroke();

  ctx.fillStyle = scene.ink;
  ctx.font = label(12, 700);
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  for (let c = 0; c < cols; c += 1) {
    const text = table.cols[c] ?? "";
    if (text) ctx.fillText(trim(text, 11), table.x + c * table.colw + 8, table.y + ROW_H / 2);
    if (c > 0) {
      ctx.beginPath();
      ctx.moveTo(table.x + c * table.colw, table.y);
      ctx.lineTo(table.x + c * table.colw, table.y + ROW_H);
      ctx.stroke();
    }
  }

  table.rows.forEach((row, r) => {
    const top = table.y + (r + 1) * ROW_H;
    for (let c = 0; c < cols; c += 1) {
      const fill = table.fills?.[`${r},${c}`];
      ctx.beginPath();
      ctx.rect(table.x + c * table.colw, top, table.colw, ROW_H);
      ctx.fillStyle = fill
        ? withAlpha(inkFor(fill, scene), scene.light ? 0.22 : 0.26)
        : scene.surface;
      ctx.fill();
      ctx.strokeStyle = fill ? inkFor(fill, scene) : color;
      ctx.stroke();

      const text = row[c] ?? "";
      if (text) {
        ctx.fillStyle = scene.ink;
        // The key column reads as a label, the rest as values.
        ctx.font = label(12, c === 0 ? 600 : 500);
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(trim(text, 11), table.x + c * table.colw + 8, top + ROW_H / 2);
      }
    }
  });

  if (table.title) {
    ctx.fillStyle = scene.muted;
    ctx.font = label(13, 600);
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    ctx.fillText(table.title, table.x, table.y - 8);
  }

  ctx.textAlign = "start";
  ctx.textBaseline = "alphabetic";
}

function drawNote(
  ctx: CanvasRenderingContext2D,
  note: NoteShape,
  scene: Scene,
  color: string,
): void {
  /* A note is the one filled shape on the board. Everything else is an
     outline, so the fill is what makes a note read as a piece of paper lying
     on top of the drawing rather than another box in it. */
  ctx.beginPath();
  ctx.rect(note.x, note.y, note.w, note.h);
  ctx.fillStyle = withAlpha(color, scene.light ? 0.16 : 0.14);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = note.width;
  ctx.stroke();

  if (!note.text) {
    ctx.fillStyle = scene.muted;
    ctx.font = label(12);
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText("double-click to write", note.x + 12, note.y + 12);
    ctx.textAlign = "start";
    ctx.textBaseline = "alphabetic";
    return;
  }

  const size = 13;
  ctx.font = label(size);
  ctx.fillStyle = scene.ink;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";

  const lineHeight = size * 1.45;
  const lines = wrap(ctx, note.text, note.w - 24);
  const room = Math.floor((note.h - 20) / lineHeight);
  lines.slice(0, room).forEach((line, index) => {
    ctx.fillText(line, note.x + 12, note.y + 11 + index * lineHeight);
  });
  if (lines.length > room) {
    // Say the note is cut off rather than pretending it ended there.
    ctx.fillStyle = scene.muted;
    ctx.fillText("…", note.x + 12, note.y + 11 + room * lineHeight);
  }

  ctx.textAlign = "start";
  ctx.textBaseline = "alphabetic";
}

/** Width of a complexity badge. Measured, because O(n log n) is not O(1). */
export function badgeSize(
  ctx: CanvasRenderingContext2D,
  badge: BadgeShape,
): { w: number; h: number } {
  ctx.font = label(12, 600);
  const time = ctx.measureText(`time ${badge.time || "?"}`).width;
  const space = ctx.measureText(`space ${badge.space || "?"}`).width;
  return { w: Math.max(96, time, space) + 22, h: 46 };
}

function drawBadge(
  ctx: CanvasRenderingContext2D,
  badge: BadgeShape,
  scene: Scene,
  color: string,
): void {
  const { w, h } = badgeSize(ctx, badge);

  ctx.beginPath();
  ctx.rect(badge.x, badge.y, w, h);
  ctx.fillStyle = scene.surface;
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = badge.width;
  ctx.stroke();

  ctx.textAlign = "left";
  ctx.textBaseline = "middle";

  const rows: [string, string][] = [
    ["time", badge.time || "?"],
    ["space", badge.space || "?"],
  ];
  rows.forEach(([name, value], index) => {
    const y = badge.y + 13 + index * 19;
    ctx.fillStyle = scene.muted;
    ctx.font = label(10, 600);
    ctx.fillText(name, badge.x + 11, y);
    ctx.fillStyle = scene.ink;
    ctx.font = label(12, 700);
    ctx.fillText(value, badge.x + 11 + 38, y);
  });

  ctx.textAlign = "start";
  ctx.textBaseline = "alphabetic";
}

function label(size: number, weight = 500): string {
  return `${weight} ${size}px "JetBrains Mono", ui-monospace, monospace`;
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
  const size = Math.max(9, width * 3.5);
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
  color: string,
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

  if (edge.bow) {
    // Perpendicular control point, so a second edge between the same pair of
    // nodes is visible rather than hidden under the first.
    const cx = (x1 + x2) / 2 - uy * edge.bow;
    const cy = (y1 + y2) / 2 + ux * edge.bow;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.quadraticCurveTo(cx, cy, x2, y2);
    ctx.stroke();
    if (edge.directed) drawArrow(ctx, cx, cy, x2, y2, edge.width, true);
  } else {
    drawArrow(ctx, x1, y1, x2, y2, edge.width, edge.directed);
  }

  if (edge.weight) {
    /* Not the midpoint: in a ring, every diagonal passes through the centre,
       so midpoint labels pile up on each other exactly where the graph is
       already busiest. A third of the way along keeps them apart. */
    const t = 0.36;
    const mx = x1 + (x2 - x1) * t - (edge.bow ? uy * edge.bow * 0.5 : 0);
    const my = y1 + (y2 - y1) * t + (edge.bow ? ux * edge.bow * 0.5 : 0);
    ctx.font = label(14);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    // Knock a hole in the line so the weight stays readable on top of it.
    ctx.fillStyle = scene.surface;
    const w = ctx.measureText(edge.weight).width + 8;
    ctx.fillRect(mx - w / 2, my - 9, w, 18);
    ctx.fillStyle = color;
    ctx.fillText(edge.weight, mx, my);
    ctx.textAlign = "start";
    ctx.textBaseline = "alphabetic";
  }
}

function drawNode(
  ctx: CanvasRenderingContext2D,
  node: NodeShape,
  scene: Scene,
  color: string,
): void {
  // Fill with the panel colour first so edges do not show through the circle.
  ctx.beginPath();
  ctx.arc(node.x, node.y, node.r, 0, Math.PI * 2);
  ctx.fillStyle = scene.surface;
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.stroke();

  // The label takes the foreground colour rather than the ink: a lime label
  // inside a lime ring is low-contrast on either theme, and the ring already
  // carries the colour.
  ctx.fillStyle = scene.ink;
  ctx.font = label(Math.round(node.r * 0.8), 600);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(trim(node.label, 4), node.x, node.y + 1);
  ctx.textAlign = "start";
  ctx.textBaseline = "alphabetic";
}

function drawGrid(
  ctx: CanvasRenderingContext2D,
  grid: GridShape,
  scene: Scene,
  color: string,
): void {
  const size = grid.cell;
  const rows = grid.kind === "matrix" ? grid.rows.length : grid.vertical ? grid.cells.length : 1;
  const cols =
    grid.kind === "matrix"
      ? Math.max(1, ...grid.rows.map((row) => row.length))
      : grid.vertical
        ? 1
        : grid.cells.length;

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const index = grid.kind === "matrix" ? c : grid.vertical ? r : c;
      const row = grid.kind === "matrix" ? r : 0;
      const at = cellOrigin(grid, index, row);
      const fill = grid.fills?.[fillKey(grid, index, row)];

      ctx.beginPath();
      ctx.rect(at.x, at.y, size, size);
      ctx.fillStyle = fill ? withAlpha(inkFor(fill, scene), scene.light ? 0.22 : 0.26) : scene.surface;
      ctx.fill();
      ctx.strokeStyle = fill ? inkFor(fill, scene) : color;
      ctx.lineWidth = grid.width;
      ctx.stroke();

      const text = cellText(grid, index, row);
      if (text) {
        ctx.fillStyle = scene.ink;
        ctx.font = label(Math.round(size * 0.34), 600);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(trim(text, 5), at.x + size / 2, at.y + size / 2);
      }
    }
  }

  /* Index rails, the way you would number the cells on paper. They are what
     make an off-by-one visible while you are still talking about it. */
  ctx.fillStyle = scene.muted;
  ctx.font = label(Math.round(size * 0.22));
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const { h } = gridSize(grid);
  if (grid.kind === "matrix" || !grid.vertical) {
    for (let c = 0; c < cols; c += 1) {
      ctx.fillText(String(c), grid.x + c * size + size / 2, grid.y + h + size * 0.26);
    }
  }
  if (grid.kind === "matrix" || grid.vertical) {
    ctx.textAlign = "right";
    for (let r = 0; r < rows; r += 1) {
      ctx.fillText(String(r), grid.x - size * 0.18, grid.y + r * size + size / 2);
    }
  }

  /* DP axis labels sit *outside* the numeric rails, at full contrast: in a DP
     table the index and the character at that index are different things, and
     running them together is the usual way one of these comes out wrong. */
  if (grid.kind === "matrix" && grid.colLabels?.length) {
    ctx.fillStyle = scene.ink;
    ctx.font = label(Math.round(size * 0.3), 700);
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    grid.colLabels.forEach((text, c) => {
      if (c < cols) ctx.fillText(trim(text, 4), grid.x + c * size + size / 2, grid.y - size * 0.18);
    });
  }

  if (grid.kind === "matrix" && grid.rowLabels?.length) {
    ctx.fillStyle = scene.ink;
    ctx.font = label(Math.round(size * 0.3), 700);
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    grid.rowLabels.forEach((text, r) => {
      if (r < rows) ctx.fillText(trim(text, 4), grid.x - size * 0.52, grid.y + r * size + size / 2);
    });
  }

  if (grid.title) {
    ctx.fillStyle = scene.muted;
    ctx.font = label(Math.round(size * 0.26), 600);
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    // Clears the column labels when a DP table has both.
    const lift = grid.kind === "matrix" && grid.colLabels?.length ? size * 0.62 : size * 0.22;
    ctx.fillText(grid.title, grid.x, grid.y - lift);
  }

  ctx.textAlign = "start";
  ctx.textBaseline = "alphabetic";
}

/* Where a marker for this cell is drawn, and in which style.
 *
 * On a one-dimensional structure the marker hangs off the outside as a caret,
 * which is how anyone would annotate `i` under an array on paper. A matrix
 * has no outside next to an interior cell — a caret below row 0 lands on top
 * of row 1 — so there it becomes a badge tucked into the cell's own corner,
 * clear of the value in the middle. */
export function pointerAnchor(
  grid: GridShape,
  index: number,
  row: number,
): { x: number; y: number; style: "below" | "right" | "badge" } {
  const at = cellOrigin(grid, index, row);
  if (grid.kind === "matrix") return { x: at.x + 3, y: at.y + 3, style: "badge" };
  if (grid.vertical) return { x: at.x + grid.cell + 4, y: at.y + grid.cell / 2, style: "right" };
  return { x: at.x + grid.cell / 2, y: at.y + grid.cell + 4, style: "below" };
}

function drawPointer(
  ctx: CanvasRenderingContext2D,
  pointer: PointerShape,
  scene: Scene,
  color: string,
): void {
  const grid = scene.grids.get(pointer.target);
  if (!grid) return;

  const row = pointer.row ?? 0;
  const size = grid.cell;
  const text = trim(pointer.label, 6);
  const { x, y, style } = pointerAnchor(grid, pointer.index, row);

  ctx.fillStyle = color;
  ctx.font = label(Math.round(size * 0.24), 700);

  if (style === "badge") {
    const w = ctx.measureText(text).width + 6;
    const h = Math.round(size * 0.3);
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = scene.surface;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x + w / 2, y + h / 2 + 0.5);
    ctx.textAlign = "start";
    ctx.textBaseline = "alphabetic";
    return;
  }

  ctx.beginPath();
  if (style === "right") {
    ctx.moveTo(x, y);
    ctx.lineTo(x + 9, y - 6);
    ctx.lineTo(x + 9, y + 6);
  } else {
    ctx.moveTo(x, y);
    ctx.lineTo(x - 6, y + 9);
    ctx.lineTo(x + 6, y + 9);
  }
  ctx.closePath();
  ctx.fill();

  ctx.textAlign = style === "right" ? "left" : "center";
  ctx.textBaseline = style === "right" ? "middle" : "top";
  ctx.fillText(text, style === "right" ? x + 13 : x, style === "right" ? y : y + 11);
  ctx.textAlign = "start";
  ctx.textBaseline = "alphabetic";
}

function trim(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** #rrggbb → rgba(), for soft fills. */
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

    case "array":
    case "matrix": {
      const { w, h } = gridSize(shape);
      return (
        x >= shape.x - radius && x <= shape.x + w + radius && y >= shape.y - radius && y <= shape.y + h + radius
      );
    }

    case "frames": {
      const { w, h } = framesSize(shape);
      return (
        x >= shape.x - radius && x <= shape.x + w + radius &&
        y >= shape.y - radius && y <= shape.y + h + radius
      );
    }

    case "table": {
      const { w, h } = tableSize(shape);
      return (
        x >= shape.x - radius && x <= shape.x + w + radius &&
        y >= shape.y - radius && y <= shape.y + h + radius
      );
    }

    // A note is filled, so unlike a rectangle its whole face is grabbable.
    case "note":
      return (
        x >= shape.x - radius && x <= shape.x + shape.w + radius &&
        y >= shape.y - radius && y <= shape.y + shape.h + radius
      );

    case "badge": {
      /* Measuring needs a canvas context, which hit testing has no reason to
         hold. The widest realistic value is about this, and over-reaching by a
         few units on an object you are trying to click is the harmless
         direction to be wrong in. */
      const w = Math.max(96, 11 * Math.max(shape.time.length, shape.space.length) + 60) + 22;
      return (
        x >= shape.x - radius && x <= shape.x + w + radius &&
        y >= shape.y - radius && y <= shape.y + 46 + radius
      );
    }

    case "pointer": {
      const grid = scene?.grids.get(shape.target);
      if (!grid) return false;
      const { x: ax, y: ay, style } = pointerAnchor(grid, shape.index, shape.row ?? 0);
      const cx = style === "right" ? ax + 12 : style === "badge" ? ax + 9 : ax;
      const cy = style === "below" ? ay + 10 : style === "badge" ? ay + 8 : ay;
      return Math.hypot(x - cx, y - cy) <= 13 + radius;
    }
  }
}

/** Move a shape by a delta. Edges and pointers follow what they reference. */
export function translate(shape: Shape, dx: number, dy: number): Shape {
  switch (shape.kind) {
    case "path":
      return { ...shape, points: shape.points.map((v, i) => (i % 2 === 0 ? v + dx : v + dy)) };
    case "arrow":
      return { ...shape, x1: shape.x1 + dx, y1: shape.y1 + dy, x2: shape.x2 + dx, y2: shape.y2 + dy };
    case "edge":
    case "pointer":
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


/* ── Measuring ───────────────────────────────────────────────────────────── */

export interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The smallest rectangle containing every shape, or null for none.
 *
 *  Used both to fit the view to the drawing and to stack a generated
 *  diagram's parts without overlapping them, which is why it lives here
 *  rather than in the canvas. */
export function shapeBounds(shapes: Shape[]): Bounds | null {
  if (!shapes.length) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const add = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };

  for (const shape of shapes) {
    switch (shape.kind) {
      case "path":
        for (let i = 0; i < shape.points.length; i += 2) add(shape.points[i]!, shape.points[i + 1]!);
        break;
      case "arrow":
        add(shape.x1, shape.y1);
        add(shape.x2, shape.y2);
        break;
      case "rect":
      case "ellipse":
        add(shape.x, shape.y);
        add(shape.x + shape.w, shape.y + shape.h);
        break;
      case "node":
        add(shape.x - shape.r, shape.y - shape.r);
        add(shape.x + shape.r, shape.y + shape.r);
        break;
      case "array":
      case "matrix": {
        const { w, h } = gridSize(shape);
        // A DP table's axis labels sit outside the grid on two sides, so they
        // have to be counted or fitting the view clips them.
        const labelled = shape.kind === "matrix" && !!shape.colLabels?.length;
        add(shape.x - (labelled ? shape.cell * 0.9 : 0), shape.y - shape.cell * (labelled ? 0.95 : 0.4));
        // Room for the index rail and any pointers hanging below.
        add(shape.x + w, shape.y + h + shape.cell * 0.9);
        break;
      }
      case "frames": {
        const { w, h } = framesSize(shape);
        add(shape.x, shape.y - 22);
        add(shape.x + w, shape.y + h);
        break;
      }
      case "table": {
        const { w, h } = tableSize(shape);
        add(shape.x, shape.y - 22);
        add(shape.x + w, shape.y + h);
        break;
      }
      case "note":
        add(shape.x, shape.y);
        add(shape.x + shape.w, shape.y + shape.h);
        break;
      case "badge":
        add(shape.x, shape.y);
        // Wider than it measures, which only ever errs toward showing it all.
        add(shape.x + 11 * Math.max(shape.time.length, shape.space.length) + 82, shape.y + 46);
        break;
      case "text":
        add(shape.x, shape.y);
        add(shape.x + shape.text.length * shape.size * 0.6, shape.y + shape.size * 1.4);
        break;
      // Both are drawn relative to something else that is already counted.
      case "edge":
      case "pointer":
        break;
      default: {
        /* Adding a shape kind and forgetting it here is invisible until
           someone presses Fit and their work scrolls off screen. This turns
           that into a compile error. */
        const unreachable: never = shape;
        void unreachable;
      }
    }
  }

  if (!Number.isFinite(minX)) return null;
  return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
}
