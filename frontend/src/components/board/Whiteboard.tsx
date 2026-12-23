import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as Y from "yjs";
import type { RoomSocket } from "../../lib/room-socket";
import type { Problem } from "../../lib/types";
import { IconButton, Label } from "../ui/primitives";
import {
  ArrowIcon,
  CursorIcon,
  EdgeIcon,
  EllipseIcon,
  EraserIcon,
  FitIcon,
  MarkIcon,
  NodeIcon,
  PenIcon,
  PlusIcon,
  PointerIcon,
  RectIcon,
  TextIcon,
  CopyIcon,
  CrossIcon,
  RedoIcon,
  TrashIcon,
  UndoIcon,
  ClockIcon,
  NoteIcon,
  ZoomInIcon,
  ZoomOutIcon,
  WandIcon,
} from "../ui/icons";
import {
  BOARD_H,
  BOARD_W,
  FRAME_H,
  NODE_R,
  NOTE_H,
  NOTE_W,
  PALETTE,
  ROW_H,
  type FramesShape,
  type GridShape,
  type TableShape,
  type NodeShape,
  type Scene,
  type Shape,
  type Tool,
  buildScene,
  cellAt,
  pointerAnchor,
  cellOrigin,
  cellText,
  drawShape,
  fillKey,
  badgeSize,
  framesSize,
  gridSize,
  shapeBounds,
  hitTest,
  tableSize,
  isShapeKey,
  newId,
  parseShape,
  translate,
  withCellText,
} from "./shapes";
import { RECIPES, type Structure, build } from "./builders";
import { buildDiagram, planDiagram } from "./fromProblem";
import "./Whiteboard.css";

const TOOLS: { id: Tool; label: string; icon: typeof PenIcon; hint: string }[] = [
  { id: "select", label: "Select", icon: CursorIcon, hint: "V — drag a box to pick several, shift-click to add" },
  { id: "node", label: "Node", icon: NodeIcon, hint: "N — drop a single node" },
  { id: "edge", label: "Edge", icon: EdgeIcon, hint: "E — drag one node onto another" },
  { id: "pointer", label: "Pointer", icon: PointerIcon, hint: "G — label a cell: i, j, left, slow" },
  { id: "mark", label: "Mark", icon: MarkIcon, hint: "M — shade cells; click a shaded one to clear" },
  { id: "pen", label: "Pen", icon: PenIcon, hint: "P" },
  { id: "rect", label: "Rectangle", icon: RectIcon, hint: "R" },
  { id: "ellipse", label: "Ellipse", icon: EllipseIcon, hint: "O" },
  { id: "arrow", label: "Arrow", icon: ArrowIcon, hint: "L" },
  { id: "text", label: "Text", icon: TextIcon, hint: "T" },
  { id: "note", label: "Note", icon: NoteIcon, hint: "S — a sticky note for the reasoning" },
  { id: "badge", label: "Complexity", icon: ClockIcon, hint: "C — park the time and space you landed on" },
  { id: "eraser", label: "Eraser", icon: EraserIcon, hint: "X" },
];

const SHORTCUTS: Record<string, Tool> = {
  v: "select",
  n: "node",
  e: "edge",
  g: "pointer",
  m: "mark",
  p: "pen",
  r: "rect",
  o: "ellipse",
  l: "arrow",
  t: "text",
  s: "note",
  c: "badge",
  x: "eraser",
};

/* How much room each kind of edit needs, and what to call it. A cell holds a
   number; a call frame holds "fib(4) -> 3". */
const EDIT_LIMITS: Partial<Record<Editing["kind"], number>> = {
  text: 120,
  frame: 40,
  badge: 30,
  tablecell: 24,
};

const EDIT_PLACEHOLDERS: Partial<Record<Editing["kind"], string>> = {
  cell: "value",
  pointer: "i",
  weight: "weight",
  node: "label",
  frame: "fib(4) -> 3",
  badge: "O(n) / O(1)",
  tablecell: "value",
  text: "text",
};

/** Edits that need a wider box than a single cell value. */
const WIDE_EDITS = new Set<Editing["kind"]>(["note", "frame", "badge", "text"]);

const WIDTHS = [2, 3, 5];
const ERASER_RADIUS = 10;
const MIN_SCALE = 0.25;
const MAX_SCALE = 3;
/** How often a drag writes to the CRDT, so the other side sees it move live
 *  without one update per pointer event. */
const DRAG_THROTTLE_MS = 50;
/* How far a duplicate lands from its original: far enough to grab, close
   enough to still read as a copy of that one. */
const DUPLICATE_OFFSET = 24;

interface View {
  scale: number;
  tx: number;
  ty: number;
}

interface Editing {
  kind: "text" | "node" | "cell" | "pointer" | "weight" | "note" | "badge" | "frame" | "tablecell";
  /** Board coordinates of the thing being edited. */
  x: number;
  y: number;
  value: string;
  targetId?: string;
  index?: number;
  row?: number;
  /** Set when editing a marker that already exists, rather than adding one. */
  existing?: string;
}

/* The shared whiteboard.
 *
 * Committed shapes come from the Y.Map and are redrawn whenever it changes.
 * The shape currently being drawn is local state and is painted on top, so a
 * stroke in progress never touches the CRDT — only the finished shape is
 * written, as one key. That keeps the number of updates on the wire
 * proportional to shapes drawn rather than to pointer-move events.
 *
 * The canvas fills its panel and the board is reached through a pan/zoom
 * viewport. Structures are mostly not drawn by hand: the Insert panel takes
 * the notation a problem already gives you and lays the whole thing out.
 */
export function Whiteboard({
  socket,
  problem,
  onContest,
}: {
  socket: RoomSocket;
  /** The problem the room is on, so the board can lay it out unprompted. */
  problem: Problem | null;
  /** Whether the room is on a contest problem instead, which has no
   *  machine-readable example to lay out -- only prose and a sample file. */
  onContest: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const [tool, setTool] = useState<Tool>("select");
  const [color, setColor] = useState<string>(PALETTE[1].value);
  const [width, setWidth] = useState(WIDTHS[1]!);
  const [directed, setDirected] = useState(true);
  const [view, setView] = useState<View>({ scale: 1, tx: 0, ty: 0 });
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [edgeFrom, setEdgeFrom] = useState<string | null>(null);
  /* What is selected. A list rather than one id, so a marquee or a
     shift-click can gather several and move or delete them together. */
  const [selection, setSelection] = useState<string[]>([]);
  const [canRedo, setCanRedo] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [themeTick, setThemeTick] = useState(0);

  const [insertOpen, setInsertOpen] = useState(false);
  const [structure, setStructure] = useState<Structure>("tree");
  const [input, setInput] = useState(RECIPES[0]!.sample);
  const [buildError, setBuildError] = useState<string | null>(null);

  const draftRef = useRef<Shape | null>(null);
  const drawingRef = useRef(false);
  const panRef = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);
  const dragRef = useRef<
    { ids: string[]; lastX: number; lastY: number; wroteAt: number } | null
  >(null);
  /* Where each dragged shape currently sits, before the throttle writes it.
     The committed copy is skipped while an id is in here, or the old position
     would show through underneath the one following the pointer. */
  const dragDraftRef = useRef<Map<string, Shape>>(new Map());
  /** The rubber-band rectangle, in board coordinates, while it is being drawn. */
  const marqueeRef = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const spaceRef = useRef(false);
  /** Loose end of an edge being dragged, in board coordinates. */
  const edgeToRef = useRef<{ x: number; y: number } | null>(null);
  /** Cells already toggled in this mark drag, so one pass does not flicker. */
  const markedRef = useRef<Set<string>>(new Set());
  /* Undo is Yjs's own, scoped to this client.

     The hand-rolled version was a stack of ids this client had added, so Undo
     could only ever delete something: moving a node, retyping a cell or
     clearing a shape left nothing to go back to. An UndoManager tracks the
     changes themselves, and because remote updates arrive under a different
     origin it still never reaches the other person's work. */
  const undoRef = useRef<Y.UndoManager | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  /* ── Scene ────────────────────────────────────────────────────────────── */

  const scene = useMemo<Scene>(() => {
    const styles = wrapRef.current ? getComputedStyle(wrapRef.current) : null;
    const surface = styles?.getPropertyValue("--bg-panel").trim() || "#121214";
    const muted = styles?.getPropertyValue("--fg-muted").trim() || "#8a8a94";
    const ink = styles?.getPropertyValue("--fg").trim() || "#e8e8ee";
    const light = document.documentElement.dataset.theme === "light";
    return buildScene(
      socket.boardObjects.entries() as Iterable<[string, string]>,
      surface,
      muted,
      ink,
      light,
    );
    // version changes on every board edit; themeTick on a light/dark switch.
  }, [socket, version, themeTick]);

  /* ── Coordinate conversion ───────────────────────────────────────────── */

  const toBoard = useCallback((event: { clientX: number; clientY: number }) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const { scale, tx, ty } = viewRef.current;
    return {
      x: (event.clientX - rect.left - tx) / scale,
      y: (event.clientY - rect.top - ty) / scale,
    };
  }, []);

  /* ── Rendering ───────────────────────────────────────────────────────── */

  const render = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { scale, tx, ty } = viewRef.current;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    drawGrid(ctx, canvas.width / dpr, canvas.height / dpr, viewRef.current, dpr, scene.muted);

    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * tx, dpr * ty);

    const dragging = dragDraftRef.current;
    for (const shape of scene.shapes) {
      // Skip the committed copy of anything mid-drag: its preview is drawn
      // below, at the pointer, and both at once reads as a doubled ghost.
      if (dragging.has(shape.id)) continue;
      drawShape(ctx, shape, scene);
    }
    for (const shape of dragging.values()) drawShape(ctx, shape, scene);
    if (draftRef.current) drawShape(ctx, draftRef.current, scene);

    const accent = scene.light ? "#4e7a00" : "#cdfa50";

    // A ring around the selected shape, and around the node an edge starts
    // from, so it is obvious what the next drag will connect to.
    const ring = (id: string | null, dash: boolean) => {
      if (!id) return;
      const shape = dragDraftRef.current.get(id) ?? scene.shapes.find((s) => s.id === id);
      if (!shape) return;
      ctx.save();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5 / scale;
      ctx.setLineDash(dash ? [6 / scale, 4 / scale] : []);
      if (shape.kind === "node") {
        ctx.beginPath();
        ctx.arc(shape.x, shape.y, shape.r + 6, 0, Math.PI * 2);
        ctx.stroke();
      } else if (shape.kind === "array" || shape.kind === "matrix") {
        const { w, h } = gridSize(shape);
        ctx.strokeRect(shape.x - 5, shape.y - 5, w + 10, h + 10);
      } else if (shape.kind === "frames") {
        const { w, h } = framesSize(shape);
        ctx.strokeRect(shape.x - 5, shape.y - 5, w + 10, h + 10);
      } else if (shape.kind === "table") {
        const { w, h } = tableSize(shape);
        ctx.strokeRect(shape.x - 5, shape.y - 5, w + 10, h + 10);
      } else if (shape.kind === "note") {
        ctx.strokeRect(shape.x - 5, shape.y - 5, shape.w + 10, shape.h + 10);
      } else if (shape.kind === "badge") {
        const { w, h } = badgeSize(ctx, shape);
        ctx.strokeRect(shape.x - 5, shape.y - 5, w + 10, h + 10);
      }
      ctx.restore();
    };
    for (const id of selection) ring(id, false);
    ring(edgeFrom, true);

    // The rubber band. Drawn last so it sits over everything it is gathering.
    const band = marqueeRef.current;
    if (band) {
      ctx.save();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1 / scale;
      ctx.setLineDash([4 / scale, 3 / scale]);
      ctx.fillStyle = `${accent}14`;
      const x = Math.min(band.x0, band.x1);
      const y = Math.min(band.y0, band.y1);
      const w = Math.abs(band.x1 - band.x0);
      const h = Math.abs(band.y1 - band.y0);
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
      ctx.restore();
    }

    // The edge being dragged, from its source node to the cursor.
    const source = edgeFrom ? scene.nodes.get(edgeFrom) : undefined;
    if (source && edgeToRef.current) {
      ctx.save();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5 / scale;
      ctx.setLineDash([6 / scale, 4 / scale]);
      ctx.beginPath();
      ctx.moveTo(source.x, source.y);
      ctx.lineTo(edgeToRef.current.x, edgeToRef.current.y);
      ctx.stroke();
      ctx.restore();
    }
  }, [scene, selection, edgeFrom]);

  /* Size the backing store to the stage. The canvas is absolutely positioned
   * so it contributes nothing to the stage's own size — were it in flow,
   * growing the canvas would grow the stage, which would grow the canvas
   * again, a ResizeObserver feedback loop. */
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      render();
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [render]);

  useEffect(() => {
    render();
  }, [render, view]);

  /* Redraw whenever anyone changes the board. */
  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    socket.boardObjects.observe(bump);
    bump();
    return () => socket.boardObjects.unobserve(bump);
  }, [socket]);

  /* The canvas paints with resolved colours, so it has to be told when the
     theme flips — CSS variables alone cannot reach into a bitmap. */
  useEffect(() => {
    const observer = new MutationObserver(() => setThemeTick((t) => t + 1));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  /* ── Viewport ────────────────────────────────────────────────────────── */

  const fit = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    const bounds = contentBounds(scene);

    // Fitting zooms out to bring everything into view, but never in past 1:1 —
    // blowing three nodes up to fill a panel is disorienting, not helpful.
    const scale = clamp(
      Math.min(rect.width / (bounds.w + 120), rect.height / (bounds.h + 120)),
      MIN_SCALE,
      1,
    );
    setView({
      scale,
      tx: rect.width / 2 - (bounds.x + bounds.w / 2) * scale,
      ty: rect.height / 2 - (bounds.y + bounds.h / 2) * scale,
    });
  }, [scene]);

  // Frame the board once on mount, so an empty room opens on a sensible area
  // rather than at an arbitrary corner.
  const didFit = useRef(false);
  useEffect(() => {
    if (didFit.current || !wrapRef.current) return;
    didFit.current = true;
    fit();
  }, [fit]);

  /* Fitting after an insert has to wait for the scene to catch up. `fit`
     closes over the scene it was built with, so calling it in the same tick
     as the write would frame the board as it was *before* the structure
     landed. This runs once `fit` has been rebuilt against the new scene. */
  const wantsFit = useRef(false);
  useEffect(() => {
    if (!wantsFit.current) return;
    wantsFit.current = false;
    fit();
  }, [fit]);

  const zoomBy = useCallback((factor: number, originX?: number, originY?: number) => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    const cx = originX ?? rect.width / 2;
    const cy = originY ?? rect.height / 2;

    setView((v) => {
      const scale = clamp(v.scale * factor, MIN_SCALE, MAX_SCALE);
      const k = scale / v.scale;
      // Keep the point under the cursor fixed while the scale changes.
      return { scale, tx: cx - (cx - v.tx) * k, ty: cy - (cy - v.ty) * k };
    });
  }, []);

  function onWheel(event: React.WheelEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (event.ctrlKey || event.metaKey) {
      zoomBy(event.deltaY < 0 ? 1.12 : 1 / 1.12, event.clientX - rect.left, event.clientY - rect.top);
      return;
    }
    setView((v) => ({ ...v, tx: v.tx - event.deltaX, ty: v.ty - event.deltaY }));
  }

  /* ── Writing ─────────────────────────────────────────────────────────── */

  /** The shape as the document currently has it, not as the last render saw
   *  it. Anything that writes a whole shape back has to start from this. */
  const liveShape = useCallback(
    (id: string): Shape | null => {
      const raw = socket.boardObjects.get(id);
      return raw ? parseShape(raw) : null;
    },
    [socket],
  );

  const commit = useCallback(
    (shape: Shape, mine = true) => {
      socket.boardObjects.set(shape.id, JSON.stringify(shape));
      void mine;
    },
    [socket],
  );

  /* ── Insert ──────────────────────────────────────────────────────────── */

  function insertStructure() {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    const { scale, tx, ty } = viewRef.current;

    // Anchor near the top-left of what is currently on screen, so the new
    // structure lands where you are looking rather than off at the origin.
    const origin = { x: (rect.width * 0.18 - tx) / scale, y: (rect.height * 0.2 - ty) / scale };

    const result = build(structure, input, {
      ...origin,
      author: socket.participantId,
      color,
      width,
    });

    if (result.error) {
      setBuildError(result.error);
      return;
    }

    // One transaction: the whole structure arrives on the other side at once,
    // rather than as a flicker of loose nodes that then grow edges.
    socket.boardDoc.transact(() => {
      for (const shape of result.shapes) socket.boardObjects.set(shape.id, JSON.stringify(shape));
    });

    setBuildError(null);
    setInsertOpen(false);
    wantsFit.current = true;
  }

  /* Lay the current problem's worked example out as structures.
   *
   * The board could already draw any of these; what it could not do was work
   * out which ones the problem called for, which is the part that costs you
   * your train of thought right when you have one. */
  function insertFromProblem() {
    const wrap = wrapRef.current;
    if (!wrap || !problem) return;

    const plan = planDiagram(problem);
    if (plan.reason) {
      setBuildError(plan.reason);
      return;
    }

    const rect = wrap.getBoundingClientRect();
    const { scale, tx, ty } = viewRef.current;

    // Below whatever is already drawn, rather than on top of it: pressing this
    // twice, or pressing it on a board someone has been working on, should add
    // to the board and not bury it.
    const existing = shapeBounds(scene.shapes);
    const origin = existing
      ? { x: existing.x, y: existing.y + existing.h + 90 }
      : { x: (rect.width * 0.18 - tx) / scale, y: (rect.height * 0.18 - ty) / scale };

    const shapes = buildDiagram(plan, {
      ...origin,
      author: socket.participantId,
      width,
    });

    if (!shapes.length) {
      setBuildError("Could not read this problem's example.");
      return;
    }

    socket.boardDoc.transact(() => {
      for (const shape of shapes) socket.boardObjects.set(shape.id, JSON.stringify(shape));
    });

    setBuildError(null);
    setInsertOpen(false);
    wantsFit.current = true;
  }

  function pickStructure(next: Structure) {
    const recipe = RECIPES.find((item) => item.id === next)!;
    // Swap the sample too, unless the box holds something the person typed.
    const samples = RECIPES.map((item) => item.sample);
    if (!input.trim() || samples.includes(input.trim())) setInput(recipe.sample);
    setStructure(next);
    setBuildError(null);
  }

  /* Create the undo manager once per board document.

     `captureTimeout` groups edits made in quick succession into one step, so
     a drag -- which writes every 50ms -- comes back in a single Undo rather
     than crawling backwards. Remote updates carry their own origin and are
     not tracked, so Undo never reaches across to the other person. */
  useEffect(() => {
    const manager = new Y.UndoManager(socket.boardObjects, { captureTimeout: 400 });
    undoRef.current = manager;

    const sync = () => {
      setCanUndo(manager.canUndo());
      setCanRedo(manager.canRedo());
    };
    manager.on("stack-item-added", sync);
    manager.on("stack-item-popped", sync);
    manager.on("stack-cleared", sync);
    sync();

    return () => {
      manager.off("stack-item-added", sync);
      manager.off("stack-item-popped", sync);
      manager.off("stack-cleared", sync);
      manager.destroy();
      undoRef.current = null;
    };
  }, [socket]);

  /* ── Selection actions ───────────────────────────────────────────────── */

  /** Remove everything selected, in one step so one Undo brings it all back. */
  const deleteSelection = useCallback(() => {
    if (!selection.length) return;
    socket.boardDoc.transact(() => {
      for (const id of selection) {
        socket.boardObjects.delete(id);
        // An edge whose end has gone would otherwise dangle, drawn to a node
        // that is no longer there.
        for (const [key, raw] of socket.boardObjects.entries()) {
          const shape = parseShape(raw);
          if (!shape) continue;
          if (shape.kind === "edge" && (shape.from === id || shape.to === id)) {
            socket.boardObjects.delete(key);
          }
          if (shape.kind === "pointer" && shape.target === id) {
            socket.boardObjects.delete(key);
          }
        }
      }
    });
    setSelection([]);
  }, [selection, socket]);

  /** Move the selection by a whole number of board units. */
  const nudgeSelection = useCallback(
    (dx: number, dy: number) => {
      if (!selection.length) return;
      socket.boardDoc.transact(() => {
        for (const id of selection) {
          const raw = socket.boardObjects.get(id);
          const shape = raw ? parseShape(raw) : null;
          if (shape) socket.boardObjects.set(id, JSON.stringify(translate(shape, dx, dy)));
        }
      });
    },
    [selection, socket],
  );

  /** Copy the selection, offset a little, and select the copies. */
  const duplicateSelection = useCallback(() => {
    if (!selection.length) return;
    // Edges are copied only when both of their nodes are, so a duplicate is
    // never wired back into the original.
    const remap = new Map<string, string>();
    for (const id of selection) remap.set(id, newId());

    const copies: Shape[] = [];
    for (const id of selection) {
      const raw = socket.boardObjects.get(id);
      const shape = raw ? parseShape(raw) : null;
      if (!shape) continue;
      if (shape.kind === "edge") {
        const from = remap.get(shape.from);
        const to = remap.get(shape.to);
        if (!from || !to) continue;
        copies.push({ ...shape, id: remap.get(id)!, from, to });
        continue;
      }
      if (shape.kind === "pointer") {
        const target = remap.get(shape.target);
        if (!target) continue;
        copies.push({ ...shape, id: remap.get(id)!, target });
        continue;
      }
      copies.push({ ...translate(shape, DUPLICATE_OFFSET, DUPLICATE_OFFSET), id: remap.get(id)! });
    }
    if (!copies.length) return;

    socket.boardDoc.transact(() => {
      for (const shape of copies) socket.boardObjects.set(shape.id, JSON.stringify(shape));
    });
    setSelection(copies.map((shape) => shape.id));
  }, [selection, socket]);

  /* ── Keyboard ────────────────────────────────────────────────────────── */

  useEffect(() => {
    const isTyping = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);

    const down = (event: KeyboardEvent) => {
      if (event.code === "Space") spaceRef.current = true;
      if (isTyping(event.target)) {
        if (event.key === "Escape") setInsertOpen(false);
        return;
      }
      if (event.ctrlKey || event.metaKey) {
        const key = event.key.toLowerCase();
        // Undo, and redo under both spellings: Ctrl+Shift+Z is the editor's,
        // Ctrl+Y is Windows'.
        if (key === "z" && !event.shiftKey) {
          event.preventDefault();
          undoRef.current?.undo();
        } else if ((key === "z" && event.shiftKey) || key === "y") {
          event.preventDefault();
          undoRef.current?.redo();
        } else if (key === "a") {
          event.preventDefault();
          setSelection(scene.shapes.map((shape) => shape.id));
        } else if (key === "d") {
          event.preventDefault();
          duplicateSelection();
        }
        return;
      }
      if (event.altKey) return;

      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        deleteSelection();
        return;
      }

      // Arrow keys nudge: one board unit, or ten with Shift, which is about
      // the spacing the generated diagrams use.
      const STEP = event.shiftKey ? 10 : 1;
      const arrows: Record<string, [number, number]> = {
        ArrowLeft: [-STEP, 0],
        ArrowRight: [STEP, 0],
        ArrowUp: [0, -STEP],
        ArrowDown: [0, STEP],
      };
      const delta = arrows[event.key];
      if (delta) {
        event.preventDefault();
        nudgeSelection(delta[0], delta[1]);
        return;
      }

      const next = SHORTCUTS[event.key.toLowerCase()];
      if (next) {
        setTool(next);
        setEdgeFrom(null);
        event.preventDefault();
        return;
      }
      if (event.key === "Escape") {
        setEdgeFrom(null);
        setSelection([]);
        setEditing(null);
        setInsertOpen(false);
      }
    };
    const up = (event: KeyboardEvent) => {
      if (event.code === "Space") spaceRef.current = false;
    };

    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [scene, deleteSelection, nudgeSelection, duplicateSelection]);

  /* ── Pointer handling ────────────────────────────────────────────────── */

  function topmostAt(x: number, y: number): Shape | null {
    // Reverse order, so the thing drawn last (and so on top) wins.
    for (let i = scene.shapes.length - 1; i >= 0; i -= 1) {
      const shape = scene.shapes[i]!;
      if (hitTest(shape, x, y, 4, scene)) return shape;
    }
    return null;
  }

  function gridAt(x: number, y: number): { grid: GridShape; index: number; row: number } | null {
    for (let i = scene.shapes.length - 1; i >= 0; i -= 1) {
      const shape = scene.shapes[i]!;
      if (shape.kind !== "array" && shape.kind !== "matrix") continue;
      const cell = cellAt(shape, x, y);
      if (cell) return { grid: shape, index: cell.index, row: cell.row };
    }
    return null;
  }

  function onPointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    const panning = event.button === 1 || spaceRef.current;
    if (event.button !== 0 && !panning) return;
    event.currentTarget.setPointerCapture(event.pointerId);

    if (panning) {
      panRef.current = { x: event.clientX, y: event.clientY, tx: view.tx, ty: view.ty };
      return;
    }

    const point = toBoard(event);

    if (tool === "node") {
      commit({
        id: newId(),
        author: socket.participantId,
        color,
        width,
        kind: "node",
        x: point.x,
        y: point.y,
        label: nextLabel(scene),
        r: NODE_R,
      } satisfies NodeShape);
      return;
    }

    if (tool === "pointer") {
      const cell = gridAt(point.x, point.y);
      if (!cell) return;
      const at = pointerAnchor(cell.grid, cell.index, cell.row);
      setEditing({
        kind: "pointer",
        x: at.x,
        y: at.y + cell.grid.cell * 0.4,
        value: "",
        targetId: cell.grid.id,
        index: cell.index,
        row: cell.row,
      });
      return;
    }

    if (tool === "mark") {
      drawingRef.current = true;
      markedRef.current = new Set();
      markCell(point.x, point.y);
      return;
    }

    // Edges are dragged from one node to another rather than clicked twice.
    // Click-to-click needs a rule for what the second click means, and every
    // such rule is wrong half the time: chaining suits a path and ruins a
    // tree. A drag says both ends in one gesture.
    if (tool === "edge") {
      const hit = topmostAt(point.x, point.y);
      if (!hit || hit.kind !== "node") {
        setEdgeFrom(null);
        return;
      }
      drawingRef.current = true;
      edgeToRef.current = point;
      setEdgeFrom(hit.id);
      return;
    }

    if (tool === "select") {
      const hit = topmostAt(point.x, point.y);
      const additive = event.shiftKey;

      if (!hit) {
        // Empty canvas: start a rubber band. Shift keeps what is already
        // selected, so a band can be added to a selection rather than
        // replacing it.
        if (!additive) setSelection([]);
        marqueeRef.current = { x0: point.x, y0: point.y, x1: point.x, y1: point.y };
        drawingRef.current = true;
        return;
      }

      // Which ids this gesture will act on. Computed here rather than read
      // from state below, because setSelection has not applied yet.
      let ids: string[];
      if (additive) {
        ids = selection.includes(hit.id)
          ? selection.filter((id) => id !== hit.id)
          : [...selection, hit.id];
      } else {
        // Clicking inside an existing multi-selection keeps it, so a group
        // can be dragged without having to re-gather it every time.
        ids = selection.includes(hit.id) ? selection : [hit.id];
      }
      setSelection(ids);

      const movable = ids.filter((id) => {
        const shape = scene.shapes.find((s) => s.id === id);
        return shape && shape.kind !== "edge" && shape.kind !== "pointer";
      });
      if (movable.length && !additive) {
        dragRef.current = { ids: movable, lastX: point.x, lastY: point.y, wroteAt: 0 };
      }
      return;
    }

    if (tool === "text") {
      setEditing({ kind: "text", x: point.x, y: point.y, value: "" });
      return;
    }

    /* A note and a badge are both placed, not dragged out: you know how big a
       sticky note is before you put it down. Both drop and immediately open
       for typing, because an empty one is no use to anybody. */
    if (tool === "note") {
      const id = newId();
      commit({
        id,
        author: socket.participantId,
        color,
        width,
        kind: "note",
        x: point.x - NOTE_W / 2,
        y: point.y - 16,
        w: NOTE_W,
        h: NOTE_H,
        text: "",
      });
      setEditing({ kind: "note", x: point.x - NOTE_W / 2 + 12, y: point.y, value: "", targetId: id });
      return;
    }

    if (tool === "badge") {
      const id = newId();
      commit({
        id,
        author: socket.participantId,
        color,
        width,
        kind: "badge",
        x: point.x - 60,
        y: point.y - 23,
        time: "",
        space: "",
      });
      setEditing({ kind: "badge", x: point.x - 60, y: point.y, value: "", targetId: id });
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
          : { ...base, kind: tool === "rect" ? "rect" : "ellipse", x: point.x, y: point.y, w: 0, h: 0 };

    render();
  }

  function onPointerMove(event: React.PointerEvent<HTMLCanvasElement>) {
    if (panRef.current) {
      const pan = panRef.current;
      setView((v) => ({ ...v, tx: pan.tx + (event.clientX - pan.x), ty: pan.ty + (event.clientY - pan.y) }));
      return;
    }

    const drag = dragRef.current;
    if (drag) {
      const point = toBoard(event);
      const dx = point.x - drag.lastX;
      const dy = point.y - drag.lastY;
      drag.lastX = point.x;
      drag.lastY = point.y;

      for (const id of drag.ids) {
        // Carry on from the preview when there is one: reading the committed
        // copy between throttled writes would snap the shape back.
        const current =
          dragDraftRef.current.get(id) ??
          (() => {
            const raw = socket.boardObjects.get(id);
            return raw ? parseShape(raw) : null;
          })();
        if (current) dragDraftRef.current.set(id, translate(current, dx, dy));
      }

      // Throttled so a drag is a handful of updates, not hundreds, while
      // still moving live on the other side.
      const now = performance.now();
      if (now - drag.wroteAt > DRAG_THROTTLE_MS) {
        drag.wroteAt = now;
        // One transaction, so the other side sees the group move at once and
        // undo treats it as a single step.
        socket.boardDoc.transact(() => {
          for (const [id, shape] of dragDraftRef.current) {
            socket.boardObjects.set(id, JSON.stringify(shape));
          }
        });
      }
      render();
      return;
    }

    if (marqueeRef.current) {
      const point = toBoard(event);
      marqueeRef.current.x1 = point.x;
      marqueeRef.current.y1 = point.y;
      render();
      return;
    }

    if (!drawingRef.current) return;
    const point = toBoard(event);

    if (tool === "edge") {
      edgeToRef.current = point;
      render();
      return;
    }

    if (tool === "mark") {
      markCell(point.x, point.y);
      return;
    }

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
    panRef.current = null;

    const drag = dragRef.current;
    if (drag) {
      // Flush whatever the throttle held back.
      const pending = dragDraftRef.current;
      if (pending.size) {
        socket.boardDoc.transact(() => {
          for (const [id, shape] of pending) socket.boardObjects.set(id, JSON.stringify(shape));
        });
        pending.clear();
      }
      dragRef.current = null;
      render();
      return;
    }

    const band = marqueeRef.current;
    if (band) {
      marqueeRef.current = null;
      drawingRef.current = false;

      const x = Math.min(band.x0, band.x1);
      const y = Math.min(band.y0, band.y1);
      const w = Math.abs(band.x1 - band.x0);
      const h = Math.abs(band.y1 - band.y0);

      // A band smaller than a few pixels is a click on empty canvas, which
      // has already cleared the selection. Treating it as a marquee would
      // select nothing and flicker the ring.
      if (w > 3 || h > 3) {
        const caught = scene.shapes
          .filter((shape) => {
            const b = shapeBounds([shape]);
            // Edges and pointers report no bounds of their own: they hang off
            // a shape that is caught on its own merits.
            if (!b) return false;
            return b.x < x + w && b.x + b.w > x && b.y < y + h && b.y + b.h > y;
          })
          .map((shape) => shape.id);
        setSelection((previous) => [...new Set([...previous, ...caught])]);
      }
      render();
      return;
    }

    if (!drawingRef.current) return;
    drawingRef.current = false;

    if (tool === "edge") {
      const end = edgeToRef.current;
      edgeToRef.current = null;
      const hit = end ? topmostAt(end.x, end.y) : null;
      if (edgeFrom && hit?.kind === "node" && hit.id !== edgeFrom) {
        commit({
          id: newId(),
          author: socket.participantId,
          color,
          width,
          kind: "edge",
          from: edgeFrom,
          to: hit.id,
          directed,
        });
      }
      setEdgeFrom(null);
      render();
      return;
    }

    if (tool === "mark") {
      markedRef.current = new Set();
      return;
    }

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

  function onDoubleClick(event: React.MouseEvent<HTMLCanvasElement>) {
    const point = toBoard(event);

    // A cell wins over the structure that contains it, so double-clicking a
    // grid edits the one value you aimed at.
    const cell = gridAt(point.x, point.y);
    if (cell) {
      const at = cellOrigin(cell.grid, cell.index, cell.row);
      setEditing({
        kind: "cell",
        x: at.x + cell.grid.cell / 2,
        y: at.y + cell.grid.cell / 2,
        value: cellText(cell.grid, cell.index, cell.row),
        targetId: cell.grid.id,
        index: cell.index,
        row: cell.row,
      });
      return;
    }

    const hit = topmostAt(point.x, point.y);
    if (!hit) return;

    if (hit.kind === "note") {
      setEditing({ kind: "note", x: hit.x + 12, y: hit.y + 16, value: hit.text, targetId: hit.id });
      return;
    }

    if (hit.kind === "badge") {
      setEditing({
        kind: "badge",
        x: hit.x,
        y: hit.y + 23,
        // One field, two values: typing "O(n log n) / O(n)" is faster than
        // tabbing between boxes, and it is how you would say it anyway.
        value: hit.time || hit.space ? `${hit.time} / ${hit.space}` : "",
        targetId: hit.id,
      });
      return;
    }

    if (hit.kind === "frames") {
      const index = frameAt(hit, point.y);
      if (index === null) return;
      const frame = hit.frames[index]!;
      setEditing({
        kind: "frame",
        x: hit.x + 9,
        y: hit.y + framesSize(hit).h - index * FRAME_H - FRAME_H / 2,
        value: frame.ret ? `${frame.label} -> ${frame.ret}` : frame.label,
        targetId: hit.id,
        index,
      });
      return;
    }

    if (hit.kind === "table") {
      const at = tableCellAt(hit, point.x, point.y);
      if (!at) return;
      setEditing({
        kind: "tablecell",
        x: hit.x + at.col * hit.colw + 8,
        y: hit.y + (at.row + 1) * ROW_H + ROW_H / 2,
        // Row -1 is the header, so its text is a column name.
        value: at.row < 0 ? (hit.cols[at.col] ?? "") : (hit.rows[at.row]?.[at.col] ?? ""),
        targetId: hit.id,
        index: at.col,
        row: at.row,
      });
      return;
    }

    if (hit.kind === "node") {
      setEditing({ kind: "node", x: hit.x, y: hit.y, value: hit.label, targetId: hit.id });
    } else if (hit.kind === "text") {
      setEditing({ kind: "text", x: hit.x, y: hit.y, value: hit.text, targetId: hit.id });
    } else if (hit.kind === "edge") {
      const a = scene.nodes.get(hit.from);
      const b = scene.nodes.get(hit.to);
      if (!a || !b) return;
      setEditing({
        kind: "weight",
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2,
        value: hit.weight ?? "",
        targetId: hit.id,
      });
    } else if (hit.kind === "pointer") {
      const grid = scene.grids.get(hit.target);
      if (!grid) return;
      const at = pointerAnchor(grid, hit.index, hit.row ?? 0);
      setEditing({
        kind: "pointer",
        x: at.x,
        y: at.y + grid.cell * 0.4,
        value: hit.label,
        targetId: grid.id,
        index: hit.index,
        row: hit.row ?? 0,
        // Reuse the existing marker rather than stacking a second one.
        existing: hit.id,
      });
    }
  }

  /** Which frame of a call stack the point falls in, counting from the base. */
  function frameAt(frames: FramesShape, y: number): number | null {
    const { h } = framesSize(frames);
    const fromTop = Math.floor((y - frames.y) / FRAME_H);
    if (fromTop < 0 || y > frames.y + h) return null;
    // Drawn bottom-up, so the topmost box is the last frame.
    const index = frames.frames.length - 1 - fromTop;
    return index >= 0 && index < frames.frames.length ? index : null;
  }

  /** Which table cell the point falls in. Row -1 is the header. */
  function tableCellAt(table: TableShape, x: number, y: number): { row: number; col: number } | null {
    const { w, h } = tableSize(table);
    if (x < table.x || x > table.x + w || y < table.y || y > table.y + h) return null;
    const col = Math.floor((x - table.x) / table.colw);
    const row = Math.floor((y - table.y) / ROW_H) - 1;
    const cols = Math.max(1, table.cols.length, ...table.rows.map((line) => line.length));
    if (col < 0 || col >= cols || row >= table.rows.length) return null;
    return { row, col };
  }

  /** Shade or unshade the cell under the point with the current ink. */
  function markCell(x: number, y: number) {
    /* Shading a call-stack frame or a map row is the same gesture as shading
       an array cell, and for the same reason: it is how you point at the step
       you are talking about. */
    const top = topmostAt(x, y);
    if (top?.kind === "frames" || top?.kind === "table") {
      const key =
        top.kind === "frames"
          ? (() => {
              const index = frameAt(top, y);
              return index === null ? null : String(index);
            })()
          : (() => {
              const at = tableCellAt(top, x, y);
              return at && at.row >= 0 ? `${at.row},${at.col}` : null;
            })();
      if (key === null) return;

      const guard = `${top.id}:${key}`;
      if (markedRef.current.has(guard)) return;
      markedRef.current.add(guard);

      const live = liveShape(top.id);
      if (!live || (live.kind !== "frames" && live.kind !== "table")) return;
      const fills = { ...(live.fills ?? {}) };
      if (fills[key] === color) delete fills[key];
      else fills[key] = color;
      socket.boardObjects.set(live.id, JSON.stringify({ ...live, fills }));
      return;
    }

    const cell = gridAt(x, y);
    if (!cell) return;

    const key = fillKey(cell.grid, cell.index, cell.row);
    const guard = `${cell.grid.id}:${key}`;
    if (markedRef.current.has(guard)) return;
    markedRef.current.add(guard);

    /* Read the grid back from the document rather than from `scene`. A drag
       marks several cells before React re-renders, so every one of those
       calls would otherwise start from the same stale copy and the last write
       would drop the fills the earlier ones added. */
    const live = liveShape(cell.grid.id);
    if (!live || (live.kind !== "array" && live.kind !== "matrix")) return;

    const fills = { ...(live.fills ?? {}) };
    if (fills[key] === color) delete fills[key];
    else fills[key] = color;

    socket.boardObjects.set(live.id, JSON.stringify({ ...live, fills }));
  }

  function erase(x: number, y: number) {
    // Snapshot first: this deletes as it goes, and mutating the map underneath
    // its own iterator is asking for trouble.
    const entries = [...socket.boardObjects.entries()].filter(([id]) => isShapeKey(id));
    const doomed = new Set<string>();

    for (const [id, raw] of entries) {
      const shape = parseShape(raw as string);
      if (shape && hitTest(shape, x, y, ERASER_RADIUS, scene)) doomed.add(id);
    }
    if (!doomed.size) return;

    // Erasing a node takes its edges with it, and erasing a structure takes
    // its pointers — otherwise the board keeps references that can never be
    // drawn and the model is quietly wrong.
    for (const [id, raw] of entries) {
      const shape = parseShape(raw as string);
      if (!shape || doomed.has(id)) continue;
      const orphaned =
        (shape.kind === "edge" && (doomed.has(shape.from) || doomed.has(shape.to))) ||
        (shape.kind === "pointer" && doomed.has(shape.target));
      if (orphaned) doomed.add(id);
    }

    // One transaction, so a drag across several shapes is a single update.
    socket.boardDoc.transact(() => {
      for (const id of doomed) socket.boardObjects.delete(id);
    });
  }

  function commitEditing() {
    if (!editing) return;
    const value = editing.value.trim();
    const { existing } = editing;

    const patch = (id: string, change: (shape: Shape) => Shape | null) => {
      const raw = socket.boardObjects.get(id);
      const shape = raw ? parseShape(raw) : null;
      if (!shape) return;
      const next = change(shape);
      if (next) socket.boardObjects.set(id, JSON.stringify(next));
      else socket.boardObjects.delete(id);
    };

    if (editing.kind === "text") {
      if (editing.targetId) {
        patch(editing.targetId, (shape) =>
          shape.kind === "text" ? (value ? { ...shape, text: value } : null) : shape,
        );
      } else if (value) {
        commit({
          id: newId(),
          author: socket.participantId,
          color,
          width,
          kind: "text",
          x: editing.x,
          y: editing.y,
          text: value,
          size: 14 + width * 3,
        });
      }
    } else if (editing.kind === "node" && editing.targetId) {
      patch(editing.targetId, (shape) => (shape.kind === "node" ? { ...shape, label: value } : shape));
    } else if (editing.kind === "weight" && editing.targetId) {
      patch(editing.targetId, (shape) =>
        shape.kind === "edge" ? { ...shape, weight: value || undefined } : shape,
      );
    } else if (editing.kind === "cell" && editing.targetId && editing.index !== undefined) {
      patch(editing.targetId, (shape) =>
        shape.kind === "array" || shape.kind === "matrix"
          ? withCellText(shape, editing.index!, editing.row ?? 0, value)
          : shape,
      );
    } else if (editing.kind === "note" && editing.targetId) {
      // A note left blank is deleted rather than left as an empty rectangle.
      patch(editing.targetId, (shape) =>
        shape.kind === "note" ? (value ? { ...shape, text: value } : null) : shape,
      );
    } else if (editing.kind === "badge" && editing.targetId) {
      const [time, space] = value.split("/").map((part) => part.trim());
      patch(editing.targetId, (shape) =>
        shape.kind !== "badge"
          ? shape
          : time || space
            ? { ...shape, time: time ?? "", space: space ?? "" }
            : null,
      );
    } else if (editing.kind === "frame" && editing.targetId && editing.index !== undefined) {
      const split = /^(.*?)\s*(?:->|=>|=)\s*(.+)$/.exec(value);
      patch(editing.targetId, (shape) => {
        if (shape.kind !== "frames") return shape;
        if (!value) {
          // Deleting the last frame deletes the stack; otherwise it pops.
          if (shape.frames.length <= 1) return null;
          return { ...shape, frames: shape.frames.filter((_, i) => i !== editing.index) };
        }
        const frames = shape.frames.map((frame, i) =>
          i === editing.index
            ? split
              ? { label: split[1]!.trim(), ret: split[2]!.trim() }
              : { label: value }
            : frame,
        );
        return { ...shape, frames };
      });
    } else if (editing.kind === "tablecell" && editing.targetId && editing.index !== undefined) {
      const col = editing.index;
      const row = editing.row ?? 0;
      patch(editing.targetId, (shape) => {
        if (shape.kind !== "table") return shape;
        if (row < 0) {
          const cols = [...shape.cols];
          cols[col] = value;
          return { ...shape, cols };
        }
        const rows = shape.rows.map((line, r) =>
          r === row ? line.map((cell, c) => (c === col ? value : cell)) : line,
        );
        return { ...shape, rows };
      });
    } else if (editing.kind === "pointer" && editing.targetId && editing.index !== undefined) {
      if (existing) {
        patch(existing, (shape) =>
          shape.kind === "pointer" ? (value ? { ...shape, label: value } : null) : shape,
        );
      } else if (value) {
        commit({
          id: newId(),
          author: socket.participantId,
          color,
          width,
          kind: "pointer",
          target: editing.targetId,
          index: editing.index,
          row: editing.row || undefined,
          label: value,
        });
      }
    }

    setEditing(null);
  }

  function undo() {
    undoRef.current?.undo();
  }

  function redo() {
    undoRef.current?.redo();
  }

  function clearAll() {
    socket.boardDoc.transact(() => {
      for (const id of [...socket.boardObjects.keys()]) socket.boardObjects.delete(id);
    });
    setSelection([]);
    setEdgeFrom(null);
  }

  function resizeGrid(delta: number) {
    const only = selection.length === 1 ? selection[0] : null;
    if (!only) return;
    const grid = liveShape(only);
    if (!grid || (grid.kind !== "array" && grid.kind !== "matrix")) return;

    if (grid.kind === "array") {
      const cells = [...grid.cells];
      if (delta > 0) cells.push("");
      else if (cells.length > 1) cells.pop();
      socket.boardObjects.set(grid.id, JSON.stringify({ ...grid, cells }));
      return;
    }

    const rows = grid.rows.map((row) => [...row]);
    if (delta > 0) rows.forEach((row) => row.push(""));
    else if ((rows[0]?.length ?? 0) > 1) rows.forEach((row) => row.pop());
    socket.boardObjects.set(grid.id, JSON.stringify({ ...grid, rows }));
  }

  // The row/column stepper only makes sense for a single grid.
  const selectedGrid =
    selection.length === 1 ? scene.grids.get(selection[0]!) : undefined;
  const recipe = RECIPES.find((item) => item.id === structure)!;

  /* ── Screen position of the inline editor ────────────────────────────── */
  const editorPos = editing
    ? { left: editing.x * view.scale + view.tx, top: editing.y * view.scale + view.ty }
    : null;

  return (
    <div className="board">
      {/* ── Toolbar ───────────────────────────────────────────────────── */}
      <div className="board__bar hair-b">
        <button
          type="button"
          className="board__insert"
          data-active={insertOpen}
          onClick={() => setInsertOpen((open) => !open)}
          title="Build a structure from its notation"
        >
          <PlusIcon />
          Insert
        </button>

        <div className="board__sep" />

        <div className="board__group">
          {TOOLS.map(({ id, label: name, icon: Icon, hint }) => (
            <IconButton
              key={id}
              label={`${name} · ${hint}`}
              active={tool === id}
              onClick={() => {
                setTool(id);
                setEdgeFrom(null);
              }}
            >
              <Icon />
            </IconButton>
          ))}
        </div>

        <div className="board__sep" />

        <div className="board__group">
          {PALETTE.map((swatch) => (
            <button
              key={swatch.value}
              type="button"
              className="board__swatch"
              data-active={color === swatch.value}
              /* The swatch shows the ink as this theme will actually draw it. */
              style={{ background: scene.light ? swatch.light : swatch.value }}
              onClick={() => setColor(swatch.value)}
              aria-label={swatch.name}
              title={swatch.name}
            />
          ))}
        </div>

        <div className="board__sep" />

        <div className="board__group">
          {WIDTHS.map((value) => (
            <button
              key={value}
              type="button"
              className="board__width"
              data-active={width === value}
              onClick={() => setWidth(value)}
              aria-label={`Stroke ${value}`}
              title={`Stroke ${value}`}
            >
              <span style={{ height: value }} />
            </button>
          ))}
        </div>

        <div className="board__spacer" />

        {tool === "edge" && (
          <button
            type="button"
            className="board__toggle"
            data-active={directed}
            onClick={() => setDirected((d) => !d)}
            title="Directed edges carry an arrowhead"
          >
            {directed ? "directed" : "undirected"}
          </button>
        )}

        {selectedGrid && (
          <div className="board__group">
            <button type="button" className="board__toggle" onClick={() => resizeGrid(-1)} title="Remove a column">
              −
            </button>
            <button type="button" className="board__toggle" onClick={() => resizeGrid(1)} title="Add a column">
              +
            </button>
          </div>
        )}

        <div className="board__group">
          {/* How much is on the board, and how much of it you have hold of. */}
          <span
            className="board__count tnum"
            data-shapes={scene.shapes.length}
            data-selected={selection.length}
            title={selection.length ? `${selection.length} selected` : "shapes on the board"}
          >
            {selection.length ? `${selection.length}/${scene.shapes.length}` : scene.shapes.length}
          </span>
          <IconButton label="Undo your last change" disabled={!canUndo} onClick={undo}>
            <UndoIcon />
          </IconButton>
          <IconButton label="Redo" disabled={!canRedo} onClick={redo}>
            <RedoIcon />
          </IconButton>
          <IconButton
            label="Duplicate the selection (Ctrl+D)"
            disabled={!selection.length}
            onClick={duplicateSelection}
          >
            <CopyIcon />
          </IconButton>
          <IconButton
            label="Delete the selection (Del)"
            disabled={!selection.length}
            onClick={deleteSelection}
          >
            <CrossIcon />
          </IconButton>
          <IconButton label="Clear the board for everyone" onClick={clearAll}>
            <TrashIcon />
          </IconButton>
        </div>
      </div>

      {/* ── Stage ─────────────────────────────────────────────────────── */}
      <div className="board__stage" ref={wrapRef}>
        <canvas
          ref={canvasRef}
          className="board__canvas"
          data-tool={tool}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={onDoubleClick}
          onWheel={onWheel}
        />

        {editing && editorPos && (
          <div className="board__editor" style={editorPos} data-wide={WIDE_EDITS.has(editing.kind) || undefined}>
            {editing.kind === "note" ? (
              /* The one multi-line field on the board. Enter has to insert a
                 newline here, so committing moves to Cmd/Ctrl+Enter. */
              <textarea
                autoFocus
                rows={5}
                value={editing.value}
                maxLength={600}
                onChange={(event) => setEditing({ ...editing, value: event.target.value })}
                onBlur={commitEditing}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) commitEditing();
                  if (event.key === "Escape") setEditing(null);
                }}
                placeholder="why this works…"
              />
            ) : (
              <input
                autoFocus
                value={editing.value}
                maxLength={EDIT_LIMITS[editing.kind] ?? 8}
                onChange={(event) => setEditing({ ...editing, value: event.target.value })}
                onBlur={commitEditing}
                onKeyDown={(event) => {
                  if (event.key === "Enter") commitEditing();
                  if (event.key === "Escape") setEditing(null);
                }}
                placeholder={EDIT_PLACEHOLDERS[editing.kind] ?? "text"}
              />
            )}
          </div>
        )}

        {/* ── Insert panel ────────────────────────────────────────────── */}
        {insertOpen && (
          <div className="board__build">
            <header className="board__buildhead">
              <Label>Build from notation</Label>
              <button type="button" onClick={() => setInsertOpen(false)} aria-label="Close">
                ×
              </button>
            </header>

            {/* The shortcut past all of this: the problem already contains a
                worked example, so there is rarely a reason to retype it. */}
            <button
              type="button"
              className="board__fromproblem"
              onClick={insertFromProblem}
              disabled={!problem}
              title={
                problem
                  ? `Lay out ${problem.title} from its own example`
                  : onContest
                    ? "A Codeforces problem states its example as prose, which Tandem cannot lay out. Build one by hand below."
                    : "Pick a problem first"
              }
            >
              <WandIcon />
              <span>{problem ? `Draw ${problem.title}` : "Draw the problem"}</span>
            </button>

            <div className="board__or">
              <span className="hair-t" />
              <Label>or build one by hand</Label>
              <span className="hair-t" />
            </div>

            <div className="board__recipes">
              {RECIPES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="board__toggle"
                  data-active={structure === item.id}
                  onClick={() => pickStructure(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <p className="board__buildhint">{recipe.hint}</p>

            <textarea
              className="board__buildinput"
              value={input}
              spellCheck={false}
              rows={structure === "graph" || structure === "matrix" ? 5 : 2}
              onChange={(event) => {
                setInput(event.target.value);
                setBuildError(null);
              }}
              onKeyDown={(event) => {
                // Enter builds; Shift+Enter is a newline, which the edge-list
                // and matrix formats need.
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  insertStructure();
                }
              }}
            />

            {buildError && <p className="board__builderror">{buildError}</p>}

            <div className="board__buildfoot">
              <span className="board__buildkey">Enter to build</span>
              <button type="button" className="board__buildgo" onClick={insertStructure}>
                Build
              </button>
            </div>
          </div>
        )}

        <div className="board__viewctl">
          <IconButton label="Zoom out" onClick={() => zoomBy(1 / 1.2)}>
            <ZoomOutIcon />
          </IconButton>
          <span className="board__zoomlevel tnum">{Math.round(view.scale * 100)}%</span>
          <IconButton label="Zoom in" onClick={() => zoomBy(1.2)}>
            <ZoomInIcon />
          </IconButton>
          <IconButton label="Fit the drawing to the panel" onClick={fit}>
            <FitIcon />
          </IconButton>
        </div>

        {!scene.shapes.length && !insertOpen && (
          <div className="board__hint">
            <Label>Draw to explain</Label>
            {problem ? (
              <>
                <p>
                  Start from the problem itself — this lays out {problem.title}&rsquo;s own example as
                  the structures it is made of, ready to mark up.
                </p>
                <button type="button" className="board__hintaction" onClick={insertFromProblem}>
                  <WandIcon />
                  <span>Draw {problem.title}</span>
                </button>
                <p className="board__hintsmall">
                  Or open <strong>Insert</strong> to build one by hand. Then annotate:{" "}
                  <kbd>G</kbd> labels a cell, <kbd>M</kbd> shades one, <kbd>S</kbd> adds a note.
                </p>
              </>
            ) : (
              <p>
                {onContest
                  ? "A Codeforces problem states its example as prose, so there is nothing to lay out automatically. "
                  : "Pick a problem and this will lay out its example for you. "}
                Paste your own notation into <strong>Insert</strong> — a tree, list, graph or grid.
                Then annotate: <kbd>G</kbd> labels a cell, <kbd>M</kbd> shades one.
              </p>
            )}
          </div>
        )}

        {edgeFrom && (
          <div className="board__nudge">Drag onto another node to connect them</div>
        )}
      </div>
    </div>
  );
}

/* ── Helpers ─────────────────────────────────────────────────────────────── */

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** A, B, … Z, A1, B1, … — short enough to read inside a circle. */
function nextLabel(scene: Scene): string {
  const used = new Set([...scene.nodes.values()].map((n) => n.label));
  for (let round = 0; round < 50; round += 1) {
    for (let i = 0; i < 26; i += 1) {
      const candidate = String.fromCharCode(65 + i) + (round ? round : "");
      if (!used.has(candidate)) return candidate;
    }
  }
  return "?";
}

/* On an empty board, frame a comfortable working area in the middle rather
   than the whole coordinate space: fitting all of it into a side panel lands
   at the minimum zoom, where a dropped node is a speck. */
const EMPTY_W = 760;
const EMPTY_H = 480;
const EMPTY_VIEW = {
  x: (BOARD_W - EMPTY_W) / 2,
  y: (BOARD_H - EMPTY_H) / 2,
  w: EMPTY_W,
  h: EMPTY_H,
};

function contentBounds(scene: Scene): { x: number; y: number; w: number; h: number } {
  return shapeBounds(scene.shapes) ?? EMPTY_VIEW;
}

/* The dot grid is painted in screen space rather than board space, so the dots
   stay the same size however far you zoom in — it reads as paper under the
   drawing instead of part of it. */
function drawGrid(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  view: View,
  dpr: number,
  color: string,
): void {
  const spacing = 24 * view.scale;
  if (spacing < 8) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.18;

  const startX = view.tx % spacing;
  const startY = view.ty % spacing;
  const radius = view.scale > 1.5 ? 1.2 : 1;

  for (let x = startX; x < width; x += spacing) {
    for (let y = startY; y < height; y += spacing) {
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}
