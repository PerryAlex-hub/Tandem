import { useCallback, useEffect, useRef, useState } from "react";
import type { RoomSocket } from "../../lib/room-socket";
import { IconButton, Label } from "../ui/primitives";
import { ArrowIcon, EllipseIcon, EraserIcon, PenIcon, RectIcon, TextIcon, TrashIcon, UndoIcon } from "../ui/icons";
import { BOARD_H, BOARD_W, PALETTE, type Shape, type Tool, drawShape, hitTest, newId, parseShape } from "./shapes";
import "./Whiteboard.css";

const TOOLS: { id: Tool; label: string; icon: typeof PenIcon }[] = [
  { id: "pen", label: "Pen", icon: PenIcon },
  { id: "rect", label: "Rectangle", icon: RectIcon },
  { id: "ellipse", label: "Ellipse", icon: EllipseIcon },
  { id: "arrow", label: "Arrow", icon: ArrowIcon },
  { id: "text", label: "Text", icon: TextIcon },
  { id: "eraser", label: "Eraser", icon: EraserIcon },
];

const WIDTHS = [2, 4, 7];
const ERASER_RADIUS = 10;
/** Breathing room between the board sheet and the panel edges. */
const STAGE_PAD = 12;

/* The shared whiteboard.
 *
 * Committed shapes come from the Y.Map and are redrawn whenever it changes.
 * The shape currently being drawn is local state and is painted on top, so a
 * stroke in progress never touches the CRDT — only the finished shape is
 * written, as one key. That keeps the number of updates on the wire
 * proportional to shapes drawn rather than to pointer-move events. */
export function Whiteboard({ socket }: { socket: RoomSocket }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState<string>(PALETTE[1].value);
  const [width, setWidth] = useState(WIDTHS[1]!);
  const [shapeCount, setShapeCount] = useState(0);
  const [canvasBox, setCanvasBox] = useState({ left: 0, top: 0, width: 0, height: 0 });

  const draftRef = useRef<Shape | null>(null);
  const drawingRef = useRef(false);
  // Ids this client created, newest last — so Undo removes your own work and
  // never someone else's.
  const mineRef = useRef<string[]>([]);
  const [canUndo, setCanUndo] = useState(false);

  const [textPrompt, setTextPrompt] = useState<{ x: number; y: number; value: string } | null>(null);

  /** Logical board coordinates from a pointer event. */
  const toBoard = useCallback((event: PointerEvent | React.PointerEvent): { x: number; y: number } => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * BOARD_W,
      y: ((event.clientY - rect.top) / rect.height) * BOARD_H,
    };
  }, []);

  /** Repaint everything: committed shapes, then the draft on top. */
  const render = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Scale the logical board onto the backing store, accounting for DPR, so
    // strokes stay crisp on a high-density display.
    const scale = canvas.width / BOARD_W;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);

    for (const raw of socket.boardObjects.values()) {
      const shape = parseShape(raw);
      if (shape) drawShape(ctx, shape);
    }

    if (draftRef.current) drawShape(ctx, draftRef.current);
  }, [socket]);

  /* Size the backing store to the stage, at device pixel ratio.
   *
   * The canvas is absolutely positioned so it contributes nothing to the
   * stage's own size. Were it in flow, growing the canvas would grow the
   * stage, which would grow the canvas again — a ResizeObserver feedback loop
   * that walks the board off the side of the panel. */
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      const available = { w: rect.width - STAGE_PAD * 2, h: rect.height - STAGE_PAD * 2 };
      if (available.w <= 0 || available.h <= 0) return;

      // Fit the board's aspect ratio inside the available space.
      const scale = Math.min(available.w / BOARD_W, available.h / BOARD_H);
      const cssWidth = Math.max(1, Math.floor(BOARD_W * scale));
      const cssHeight = Math.max(1, Math.floor(BOARD_H * scale));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      canvas.style.width = `${cssWidth}px`;
      canvas.style.height = `${cssHeight}px`;
      canvas.width = Math.floor(cssWidth * dpr);
      canvas.height = Math.floor(cssHeight * dpr);

      // The text overlay is positioned against the canvas, not the stage, so
      // it needs the canvas's placement within it.
      setCanvasBox({
        left: (rect.width - cssWidth) / 2,
        top: (rect.height - cssHeight) / 2,
        width: cssWidth,
        height: cssHeight,
      });

      render();
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [render]);

  /* Redraw on any remote or local change to the shared map. */
  useEffect(() => {
    const onChange = () => {
      setShapeCount(socket.boardObjects.size);
      // Keep the undo stack honest if someone else cleared the board.
      mineRef.current = mineRef.current.filter((id) => socket.boardObjects.has(id));
      setCanUndo(mineRef.current.length > 0);
      render();
    };

    socket.boardObjects.observe(onChange);
    onChange();
    return () => socket.boardObjects.unobserve(onChange);
  }, [socket, render]);

  const commit = useCallback(
    (shape: Shape) => {
      socket.boardObjects.set(shape.id, JSON.stringify(shape));
      mineRef.current.push(shape.id);
      setCanUndo(true);
    },
    [socket],
  );

  /* ── Pointer handling ─────────────────────────────────────────────────── */

  function onPointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0) return;
    const point = toBoard(event);
    event.currentTarget.setPointerCapture(event.pointerId);

    if (tool === "text") {
      setTextPrompt({ x: point.x, y: point.y, value: "" });
      return;
    }

    drawingRef.current = true;

    if (tool === "eraser") {
      erase(point.x, point.y);
      return;
    }

    const base = { id: newId(), author: socket.participantId, color, width };

    draftRef.current =
      tool === "pen"
        ? { ...base, kind: "path", points: [point.x, point.y] }
        : tool === "arrow"
          ? { ...base, kind: "arrow", x1: point.x, y1: point.y, x2: point.x, y2: point.y }
          : { ...base, kind: tool, x: point.x, y: point.y, w: 0, h: 0 };

    render();
  }

  function onPointerMove(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    const point = toBoard(event);

    if (tool === "eraser") {
      erase(point.x, point.y);
      return;
    }

    const draft = draftRef.current;
    if (!draft) return;

    if (draft.kind === "path") {
      draft.points.push(point.x, point.y);
    } else if (draft.kind === "arrow") {
      draft.x2 = point.x;
      draft.y2 = point.y;
    } else if (draft.kind === "rect" || draft.kind === "ellipse") {
      draft.w = point.x - draft.x;
      draft.h = point.y - draft.y;
    }

    render();
  }

  function onPointerUp() {
    if (!drawingRef.current) return;
    drawingRef.current = false;

    const draft = draftRef.current;
    draftRef.current = null;

    if (draft) {
      // Drop accidental zero-size shapes from a stray click.
      const meaningful =
        draft.kind === "path"
          ? draft.points.length >= 2
          : draft.kind === "arrow"
            ? Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1) > 4
            : draft.kind === "rect" || draft.kind === "ellipse"
              ? Math.abs(draft.w) > 4 && Math.abs(draft.h) > 4
              : true;

      if (meaningful) commit(draft);
    }

    render();
  }

  function erase(x: number, y: number) {
    // One transaction per erase pass, so a drag that crosses several shapes
    // becomes a single update rather than one per shape.
    socket.boardDoc.transact(() => {
      for (const [id, raw] of socket.boardObjects.entries()) {
        const shape = parseShape(raw);
        if (shape && hitTest(shape, x, y, ERASER_RADIUS)) socket.boardObjects.delete(id);
      }
    });
  }

  function undo() {
    const id = mineRef.current.pop();
    if (id) socket.boardObjects.delete(id);
    setCanUndo(mineRef.current.length > 0);
  }

  function clearAll() {
    socket.boardDoc.transact(() => {
      for (const id of [...socket.boardObjects.keys()]) socket.boardObjects.delete(id);
    });
    mineRef.current = [];
    setCanUndo(false);
  }

  function commitText() {
    if (!textPrompt) return;
    const text = textPrompt.value.trim();
    if (text) {
      commit({
        id: newId(),
        author: socket.participantId,
        color,
        width,
        kind: "text",
        x: textPrompt.x,
        y: textPrompt.y,
        text,
        size: 14 + width * 3,
      });
    }
    setTextPrompt(null);
  }

  return (
    <div className="board">
      {/* ── Toolbar ───────────────────────────────────────────────────── */}
      <div className="board__bar hair-b">
        <div className="board__group">
          {TOOLS.map(({ id, label, icon: Icon }) => (
            <IconButton key={id} label={label} active={tool === id} onClick={() => setTool(id)}>
              <Icon />
            </IconButton>
          ))}
        </div>

        <div className="board__sep" />

        <div className="board__group">
          {PALETTE.map((swatch) => (
            <button
              key={swatch.value}
              className="board__swatch"
              data-active={color === swatch.value || undefined}
              style={{ background: swatch.value }}
              onClick={() => setColor(swatch.value)}
              aria-label={swatch.name}
              title={swatch.name}
              type="button"
            />
          ))}
        </div>

        <div className="board__sep" />

        <div className="board__group">
          {WIDTHS.map((value) => (
            <button
              key={value}
              className="board__width"
              data-active={width === value || undefined}
              onClick={() => setWidth(value)}
              aria-label={`Stroke ${value}`}
              title={`Stroke ${value}`}
              type="button"
            >
              <span style={{ width: value * 2 + 4, height: value, background: "currentColor" }} />
            </button>
          ))}
        </div>

        <div className="board__spacer" />

        <div className="board__group">
          <span className="label tnum board__count">{shapeCount}</span>
          <IconButton label="Undo your last shape" onClick={undo} disabled={!canUndo}>
            <UndoIcon />
          </IconButton>
          <IconButton label="Clear the board for everyone" onClick={clearAll} disabled={shapeCount === 0}>
            <TrashIcon />
          </IconButton>
        </div>
      </div>

      {/* ── Canvas ────────────────────────────────────────────────────── */}
      <div className="board__stage dotgrid" ref={wrapRef}>
        <canvas
          ref={canvasRef}
          className="board__canvas"
          data-tool={tool}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        />

        {shapeCount === 0 && !textPrompt && (
          <div className="board__hint">
            <Label>Draw to explain · everyone sees it live</Label>
          </div>
        )}

        {textPrompt && (
          <div
            className="board__textinput"
            style={{
              left: canvasBox.left + (textPrompt.x / BOARD_W) * canvasBox.width,
              top: canvasBox.top + (textPrompt.y / BOARD_H) * canvasBox.height,
            }}
          >
            <input
              autoFocus
              value={textPrompt.value}
              onChange={(e) => setTextPrompt({ ...textPrompt, value: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitText();
                if (e.key === "Escape") setTextPrompt(null);
              }}
              onBlur={commitText}
              placeholder="Type, then Enter"
              style={{ color }}
              aria-label="Whiteboard text"
            />
          </div>
        )}
      </div>
    </div>
  );
}
