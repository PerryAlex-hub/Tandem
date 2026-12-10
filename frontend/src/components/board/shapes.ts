/* The whiteboard's data model.
 *
 * Shapes live in a Y.Map keyed by id, each value a JSON string. Keying by id
 * rather than holding one array is what makes concurrent drawing work: two
 * people adding shapes touch different keys, so there is nothing to merge, and
 * an erase is a key deletion that converges the same way.
 *
 * Coordinates are in a fixed logical board (BOARD_W × BOARD_H) rather than
 * screen pixels, and the canvas scales that board to fit. Without this, the
 * same drawing would land in different places for people with different window
 * sizes. */

export const BOARD_W = 1600;
export const BOARD_H = 1000;

export type Tool = "pen" | "rect" | "ellipse" | "arrow" | "text" | "eraser";

interface Base {
  id: string;
  author: string;
  color: string;
  width: number;
}

export type Shape =
  | (Base & { kind: "path"; points: number[] })
  | (Base & { kind: "rect"; x: number; y: number; w: number; h: number })
  | (Base & { kind: "ellipse"; x: number; y: number; w: number; h: number })
  | (Base & { kind: "arrow"; x1: number; y1: number; x2: number; y2: number })
  | (Base & { kind: "text"; x: number; y: number; text: string; size: number });

export const PALETTE = [
  { name: "chalk", value: "#e8e8ee" },
  { name: "lime", value: "#cdfa50" },
  { name: "jade", value: "#6fd3a0" },
  { name: "sky", value: "#8bb9f0" },
  { name: "amber", value: "#f2b23c" },
  { name: "coral", value: "#ff6b5e" },
  { name: "violet", value: "#c6a0f6" },
] as const;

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

/* ── Drawing ─────────────────────────────────────────────────────────────── */

export function drawShape(ctx: CanvasRenderingContext2D, shape: Shape): void {
  ctx.strokeStyle = shape.color;
  ctx.fillStyle = shape.color;
  ctx.lineWidth = shape.width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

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

    case "arrow": {
      const { x1, y1, x2, y2 } = shape;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      const angle = Math.atan2(y2 - y1, x2 - x1);
      const head = Math.max(10, shape.width * 4);
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 7), y2 - head * Math.sin(angle - Math.PI / 7));
      ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 7), y2 - head * Math.sin(angle + Math.PI / 7));
      ctx.closePath();
      ctx.fill();
      return;
    }

    case "text":
      ctx.font = `500 ${shape.size}px "JetBrains Mono", ui-monospace, monospace`;
      ctx.textBaseline = "top";
      shape.text.split("\n").forEach((line, index) => {
        ctx.fillText(line, shape.x, shape.y + index * shape.size * 1.4);
      });
      return;
  }
}

/* ── Hit testing, for the eraser ─────────────────────────────────────────── */

export function hitTest(shape: Shape, x: number, y: number, radius: number): boolean {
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
