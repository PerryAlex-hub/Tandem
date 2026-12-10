import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RoomSocket } from "../../lib/room-socket";
import { IconButton, Label } from "../ui/primitives";
import {
  ArrayIcon,
  ArrowIcon,
  CursorIcon,
  EdgeIcon,
  EllipseIcon,
  EraserIcon,
  FitIcon,
  NodeIcon,
  PauseIcon,
  PenIcon,
  PlayIcon,
  RectIcon,
  StepBackIcon,
  StepForwardIcon,
  TextIcon,
  TrashIcon,
  UndoIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "../ui/icons";
import {
  BOARD_H,
  BOARD_W,
  CELL_H,
  CELL_W,
  META_PREFIX,
  NODE_R,
  PALETTE,
  type ArrayShape,
  type NodeShape,
  type Scene,
  type Shape,
  type Tool,
  buildScene,
  cellAt,
  drawShape,
  hitTest,
  isShapeKey,
  newId,
  parseShape,
  translate,
} from "./shapes";
import { ALGORITHMS, type Algorithm, defaultStart, highlightFor, planTraversal } from "./traversal";
import "./Whiteboard.css";

const TOOLS: { id: Tool; label: string; icon: typeof PenIcon; hint: string }[] = [
  { id: "select", label: "Select", icon: CursorIcon, hint: "V — move things, double-click to rename" },
  { id: "node", label: "Node", icon: NodeIcon, hint: "N — click to drop a node" },
  { id: "edge", label: "Edge", icon: EdgeIcon, hint: "E — click one node, then another" },
  { id: "array", label: "Array", icon: ArrayIcon, hint: "A — click to drop an array" },
  { id: "pen", label: "Pen", icon: PenIcon, hint: "P" },
  { id: "rect", label: "Rectangle", icon: RectIcon, hint: "R" },
  { id: "ellipse", label: "Ellipse", icon: EllipseIcon, hint: "O" },
  { id: "arrow", label: "Arrow", icon: ArrowIcon, hint: "L" },
  { id: "text", label: "Text", icon: TextIcon, hint: "T" },
  { id: "eraser", label: "Eraser", icon: EraserIcon, hint: "X" },
];

const SHORTCUTS: Record<string, Tool> = {
  v: "select",
  n: "node",
  e: "edge",
  a: "array",
  p: "pen",
  r: "rect",
  o: "ellipse",
  l: "arrow",
  t: "text",
  x: "eraser",
};

const WIDTHS = [2, 4, 7];
const ERASER_RADIUS = 10;
const MIN_SCALE = 0.25;
const MAX_SCALE = 3;
/** How often a drag writes to the CRDT, so the other side sees it move live
 *  without one update per pointer event. */
const DRAG_THROTTLE_MS = 50;
const PLAY_INTERVAL_MS = 850;

/** Where the shared playback head lives in the board map. */
const PLAY_KEY = `${META_PREFIX}play`;

interface Playback {
  algo: Algorithm;
  start: string | null;
  step: number;
}

interface View {
  scale: number;
  tx: number;
  ty: number;
}

interface Editing {
  kind: "text" | "node" | "cell";
  /** Board coordinates of the thing being edited. */
  x: number;
  y: number;
  value: string;
  targetId?: string;
  index?: number;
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
 * viewport, rather than a fixed sheet letterboxed in the middle. Playback
 * state is a single key in the same CRDT map, so when one person presses play
 * the other watches the same step.
 */
export function Whiteboard({ socket }: { socket: RoomSocket }) {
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
  const [selected, setSelected] = useState<string | null>(null);
  const [playOpen, setPlayOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [themeTick, setThemeTick] = useState(0);

  const draftRef = useRef<Shape | null>(null);
  const drawingRef = useRef(false);
  const panRef = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);
  const dragRef = useRef<{ id: string; lastX: number; lastY: number; wroteAt: number } | null>(null);
  const spaceRef = useRef(false);
  /** Loose end of an edge being dragged, in board coordinates. */
  const edgeToRef = useRef<{ x: number; y: number } | null>(null);
  // Ids this client created, newest last — so Undo removes your own work and
  // never someone else's.
  const mineRef = useRef<string[]>([]);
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

  const playback = useMemo<Playback | null>(() => {
    const raw = socket.boardObjects.get(PLAY_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as Playback;
    } catch {
      return null;
    }
  }, [socket, version]);

  const steps = useMemo(
    () => (playback ? planTraversal(scene, playback.algo, playback.start) : []),
    [scene, playback?.algo, playback?.start],
  );

  const stepIndex = Math.min(playback?.step ?? 0, Math.max(0, steps.length - 1));
  const current = steps[stepIndex];
  const highlight = useMemo(() => highlightFor(current), [current]);

  const nodeList = useMemo(() => [...scene.nodes.values()], [scene]);
  const hasStructure = nodeList.length > 0 || scene.shapes.some((s) => s.kind === "array");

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

    for (const shape of scene.shapes) drawShape(ctx, shape, scene, highlight);
    if (draftRef.current) drawShape(ctx, draftRef.current, scene, highlight);

    // A ring around the selected shape, and around the node an edge starts
    // from, so it is obvious what the next click will connect to.
    const ring = (id: string | null, dash: boolean) => {
      if (!id) return;
      const shape = scene.shapes.find((s) => s.id === id);
      if (!shape) return;
      ctx.save();
      ctx.strokeStyle = scene.light ? "#4e7a00" : "#cdfa50";
      ctx.lineWidth = 1.5 / scale;
      ctx.setLineDash(dash ? [6 / scale, 4 / scale] : []);
      if (shape.kind === "node") {
        ctx.beginPath();
        ctx.arc(shape.x, shape.y, shape.r + 7, 0, Math.PI * 2);
        ctx.stroke();
      } else if (shape.kind === "array") {
        const h = Math.round(shape.cell * (CELL_H / CELL_W));
        ctx.strokeRect(shape.x - 5, shape.y - 5, shape.cell * shape.cells.length + 10, h + 10);
      }
      ctx.restore();
    };
    ring(selected, false);
    ring(edgeFrom, true);

    // The edge being dragged, from its source node to the cursor.
    const source = edgeFrom ? scene.nodes.get(edgeFrom) : undefined;
    if (source && edgeToRef.current) {
      ctx.save();
      ctx.strokeStyle = scene.light ? "#4e7a00" : "#cdfa50";
      ctx.lineWidth = 1.5 / scale;
      ctx.setLineDash([6 / scale, 4 / scale]);
      ctx.beginPath();
      ctx.moveTo(source.x, source.y);
      ctx.lineTo(edgeToRef.current.x, edgeToRef.current.y);
      ctx.stroke();
      ctx.restore();
    }
  }, [scene, highlight, selected, edgeFrom]);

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

    // Fitting zooms out to bring everything into view, but never in past
    // 1:1 — blowing three nodes up to fill a panel is disorienting, not
    // helpful.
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

  const commit = useCallback(
    (shape: Shape, mine = true) => {
      socket.boardObjects.set(shape.id, JSON.stringify(shape));
      if (mine) {
        mineRef.current.push(shape.id);
        setCanUndo(true);
      }
    },
    [socket],
  );

  const setPlayback = useCallback(
    (next: Partial<Playback>) => {
      const base: Playback = playback ?? { algo: "bfs", start: defaultStart(scene), step: 0 };
      socket.boardObjects.set(PLAY_KEY, JSON.stringify({ ...base, ...next }));
    },
    [socket, playback, scene],
  );

  /* ── Playback ────────────────────────────────────────────────────────── */

  useEffect(() => {
    if (!playing) return;
    if (!steps.length) {
      setPlaying(false);
      return;
    }
    const timer = window.setInterval(() => {
      const at = playback?.step ?? 0;
      if (at >= steps.length - 1) {
        setPlaying(false);
        return;
      }
      setPlayback({ step: at + 1 });
    }, PLAY_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [playing, steps.length, playback?.step, setPlayback]);

  const startPlayback = (algo: Algorithm) => {
    setPlayOpen(true);
    setPlayback({ algo, start: playback?.start ?? defaultStart(scene), step: 0 });
    setPlaying(false);
  };

  /* ── Keyboard ────────────────────────────────────────────────────────── */

  useEffect(() => {
    const isTyping = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);

    const down = (event: KeyboardEvent) => {
      if (event.code === "Space") spaceRef.current = true;
      if (isTyping(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;

      const next = SHORTCUTS[event.key.toLowerCase()];
      if (next) {
        setTool(next);
        setEdgeFrom(null);
        event.preventDefault();
        return;
      }
      if (event.key === "Escape") {
        setEdgeFrom(null);
        setSelected(null);
        setEditing(null);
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
  }, []);

  /* ── Pointer handling ────────────────────────────────────────────────── */

  function topmostAt(x: number, y: number): Shape | null {
    // Reverse order, so the thing drawn last (and so on top) wins.
    for (let i = scene.shapes.length - 1; i >= 0; i -= 1) {
      const shape = scene.shapes[i]!;
      if (hitTest(shape, x, y, 4, scene)) return shape;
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
      const node: NodeShape = {
        id: newId(),
        author: socket.participantId,
        color,
        width,
        kind: "node",
        x: point.x,
        y: point.y,
        label: nextLabel(scene),
        r: NODE_R,
      };
      commit(node);
      return;
    }

    if (tool === "array") {
      const array: ArrayShape = {
        id: newId(),
        author: socket.participantId,
        color,
        width,
        kind: "array",
        x: point.x,
        y: point.y,
        cells: ["", "", "", "", "", ""],
        cell: CELL_W,
      };
      commit(array);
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
      setSelected(hit?.id ?? null);
      if (hit && hit.kind !== "edge") {
        dragRef.current = { id: hit.id, lastX: point.x, lastY: point.y, wroteAt: 0 };
      }
      return;
    }

    if (tool === "text") {
      setEditing({ kind: "text", x: point.x, y: point.y, value: "" });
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
      const raw = socket.boardObjects.get(drag.id);
      const shape = raw ? parseShape(raw) : null;
      if (shape) {
        const moved = translate(shape, point.x - drag.lastX, point.y - drag.lastY);
        drag.lastX = point.x;
        drag.lastY = point.y;
        // Throttled so a drag is a handful of updates, not hundreds, while
        // still moving live on the other side.
        const now = performance.now();
        if (now - drag.wroteAt > DRAG_THROTTLE_MS) {
          drag.wroteAt = now;
          socket.boardObjects.set(drag.id, JSON.stringify(moved));
        } else {
          draftRef.current = moved;
          render();
        }
      }
      return;
    }

    if (!drawingRef.current) return;
    const point = toBoard(event);

    if (tool === "edge") {
      edgeToRef.current = point;
      render();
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
      if (draftRef.current) {
        socket.boardObjects.set(drag.id, JSON.stringify(draftRef.current));
        draftRef.current = null;
      }
      dragRef.current = null;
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
    const hit = topmostAt(point.x, point.y);
    if (!hit) return;

    if (hit.kind === "node") {
      setEditing({ kind: "node", x: hit.x, y: hit.y, value: hit.label, targetId: hit.id });
    } else if (hit.kind === "array") {
      const index = cellAt(hit, point.x, point.y);
      if (index >= 0) {
        setEditing({
          kind: "cell",
          x: hit.x + index * hit.cell + hit.cell / 2,
          y: hit.y + Math.round(hit.cell * (CELL_H / CELL_W)) / 2,
          value: hit.cells[index] ?? "",
          targetId: hit.id,
          index,
        });
      }
    } else if (hit.kind === "text") {
      setEditing({ kind: "text", x: hit.x, y: hit.y, value: hit.text, targetId: hit.id });
    }
  }

  function erase(x: number, y: number) {
    // One transaction per erase pass, so a drag that crosses several shapes
    // becomes a single update rather than one per shape.
    socket.boardDoc.transact(() => {
      for (const [id, raw] of socket.boardObjects.entries()) {
        if (!isShapeKey(id)) continue;
        const shape = parseShape(raw);
        if (!shape || !hitTest(shape, x, y, ERASER_RADIUS, scene)) continue;
        socket.boardObjects.delete(id);

        // Erasing a node takes its edges with it, otherwise the board keeps
        // edges that can never be drawn and the graph is quietly wrong.
        if (shape.kind === "node") {
          for (const [edgeId, edgeRaw] of socket.boardObjects.entries()) {
            if (!isShapeKey(edgeId)) continue;
            const edge = parseShape(edgeRaw);
            if (edge?.kind === "edge" && (edge.from === shape.id || edge.to === shape.id)) {
              socket.boardObjects.delete(edgeId);
            }
          }
        }
      }
    });
  }

  function commitEditing() {
    if (!editing) return;
    const value = editing.value.trim();

    if (editing.kind === "text") {
      if (editing.targetId) {
        const raw = socket.boardObjects.get(editing.targetId);
        const shape = raw ? parseShape(raw) : null;
        if (shape?.kind === "text") {
          if (value) commit({ ...shape, text: value }, false);
          else socket.boardObjects.delete(editing.targetId);
        }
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
      const raw = socket.boardObjects.get(editing.targetId);
      const shape = raw ? parseShape(raw) : null;
      if (shape?.kind === "node") commit({ ...shape, label: value }, false);
    } else if (editing.kind === "cell" && editing.targetId && editing.index !== undefined) {
      const raw = socket.boardObjects.get(editing.targetId);
      const shape = raw ? parseShape(raw) : null;
      if (shape?.kind === "array") {
        const cells = [...shape.cells];
        cells[editing.index] = value;
        commit({ ...shape, cells }, false);
      }
    }

    setEditing(null);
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
    setSelected(null);
    setEdgeFrom(null);
  }

  function resizeArray(delta: number) {
    if (!selected) return;
    const raw = socket.boardObjects.get(selected);
    const shape = raw ? parseShape(raw) : null;
    if (shape?.kind !== "array") return;
    const cells = [...shape.cells];
    if (delta > 0) cells.push("");
    else if (cells.length > 1) cells.pop();
    commit({ ...shape, cells }, false);
  }

  const selectedShape = selected ? scene.shapes.find((s) => s.id === selected) : undefined;
  const label = (id: string) => scene.nodes.get(id)?.label || "?";

  /* ── Screen position of the inline editor ────────────────────────────── */
  const editorPos = editing
    ? { left: editing.x * view.scale + view.tx, top: editing.y * view.scale + view.ty }
    : null;

  return (
    <div className="board">
      {/* ── Toolbar ───────────────────────────────────────────────────── */}
      <div className="board__bar hair-b">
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
            title="Directed edges carry an arrowhead and are only walkable one way"
          >
            {directed ? "directed" : "undirected"}
          </button>
        )}

        {selectedShape?.kind === "array" && (
          <div className="board__group">
            <button type="button" className="board__toggle" onClick={() => resizeArray(-1)} title="Remove a cell">
              −
            </button>
            <button type="button" className="board__toggle" onClick={() => resizeArray(1)} title="Add a cell">
              +
            </button>
          </div>
        )}

        <div className="board__group">
          <span className="board__count tnum">{scene.shapes.length}</span>
          <IconButton label="Undo your last shape" disabled={!canUndo} onClick={undo}>
            <UndoIcon />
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
          <div className="board__editor" style={editorPos}>
            <input
              autoFocus
              value={editing.value}
              maxLength={editing.kind === "text" ? 120 : 8}
              onChange={(event) => setEditing({ ...editing, value: event.target.value })}
              onBlur={commitEditing}
              onKeyDown={(event) => {
                if (event.key === "Enter") commitEditing();
                if (event.key === "Escape") setEditing(null);
              }}
              placeholder={editing.kind === "cell" ? "value" : editing.kind === "node" ? "label" : "text"}
            />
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

        {!scene.shapes.length && (
          <div className="board__hint">
            <Label>Draw to explain</Label>
            <p>
              <kbd>N</kbd> drops a node, <kbd>E</kbd> joins two of them, <kbd>A</kbd> drops an array.
              Build a graph and press play to walk it.
            </p>
          </div>
        )}

        {edgeFrom && (
          <div className="board__nudge">
            Drag from <strong>{label(edgeFrom)}</strong> onto another node to connect them
          </div>
        )}
      </div>

      {/* ── Playback ──────────────────────────────────────────────────── */}
      {hasStructure && (
        <div className="board__play hair-t" data-open={playOpen}>
          <div className="board__playhead">
            <button
              type="button"
              className="board__toggle board__playtoggle"
              onClick={() => setPlayOpen((open) => !open)}
            >
              <PlayIcon />
              Run a traversal
            </button>

            {playOpen && (
              <div className="board__algos">
                {ALGORITHMS.filter((a) =>
                  a.needs === "array" ? scene.shapes.some((s) => s.kind === "array") : nodeList.length > 0,
                ).map((algo) => (
                  <button
                    key={algo.id}
                    type="button"
                    className="board__toggle"
                    data-active={playback?.algo === algo.id}
                    onClick={() => startPlayback(algo.id)}
                  >
                    {algo.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {playOpen && playback && (
            <>
              <div className="board__transport">
                {nodeList.length > 0 && playback.algo !== "scan" && (
                  <label className="board__start">
                    <span className="label">From</span>
                    <select
                      value={playback.start ?? ""}
                      onChange={(event) => setPlayback({ start: event.target.value, step: 0 })}
                    >
                      {nodeList.map((node) => (
                        <option key={node.id} value={node.id}>
                          {node.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <IconButton
                  label="Step back"
                  disabled={stepIndex <= 0}
                  onClick={() => setPlayback({ step: Math.max(0, stepIndex - 1) })}
                >
                  <StepBackIcon />
                </IconButton>

                <IconButton
                  label={playing ? "Pause" : "Play"}
                  active={playing}
                  disabled={steps.length < 2}
                  onClick={() => {
                    if (!playing && stepIndex >= steps.length - 1) setPlayback({ step: 0 });
                    setPlaying((p) => !p);
                  }}
                >
                  {playing ? <PauseIcon /> : <PlayIcon />}
                </IconButton>

                <IconButton
                  label="Step forward"
                  disabled={stepIndex >= steps.length - 1}
                  onClick={() => setPlayback({ step: Math.min(steps.length - 1, stepIndex + 1) })}
                >
                  <StepForwardIcon />
                </IconButton>

                <input
                  className="board__scrub"
                  type="range"
                  min={0}
                  max={Math.max(0, steps.length - 1)}
                  value={stepIndex}
                  onChange={(event) => {
                    setPlaying(false);
                    setPlayback({ step: Number(event.target.value) });
                  }}
                  aria-label="Traversal step"
                />

                <span className="board__stepcount tnum">
                  {steps.length ? `${stepIndex + 1}/${steps.length}` : "—"}
                </span>
              </div>

              <div className="board__readout">
                <p className="board__note">{current?.note ?? "Nothing to walk yet."}</p>
                {current && playback.algo !== "scan" && (
                  <dl className="board__state">
                    <div>
                      <dt className="label">{playback.algo === "dfs" ? "Stack" : "Queue"}</dt>
                      <dd className="tnum">{current.frontier.map(label).join(" ") || "·"}</dd>
                    </div>
                    <div>
                      <dt className="label">Order</dt>
                      <dd className="tnum">{current.order.map(label).join(" → ") || "·"}</dd>
                    </div>
                  </dl>
                )}
              </div>
            </>
          )}
        </div>
      )}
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
   than the whole coordinate space: fitting all of 1600x1000 into a side panel
   lands at the minimum zoom, where a dropped node is a speck. */
const EMPTY_W = 760;
const EMPTY_H = 480;
const EMPTY_VIEW = {
  x: (BOARD_W - EMPTY_W) / 2,
  y: (BOARD_H - EMPTY_H) / 2,
  w: EMPTY_W,
  h: EMPTY_H,
};

function contentBounds(scene: Scene): { x: number; y: number; w: number; h: number } {
  if (!scene.shapes.length) return EMPTY_VIEW;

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

  for (const shape of scene.shapes) {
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
        add(shape.x, shape.y);
        add(shape.x + shape.cell * shape.cells.length, shape.y + shape.cell * (CELL_H / CELL_W));
        break;
      case "text":
        add(shape.x, shape.y);
        add(shape.x + shape.text.length * shape.size * 0.6, shape.y + shape.size * 1.4);
        break;
      case "edge":
        break;
    }
  }

  if (!Number.isFinite(minX)) return EMPTY_VIEW;
  return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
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
