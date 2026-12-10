import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import "./Split.css";

/* A two-pane resizable split.
 *
 * The divider is a 1px hairline that widens its *hit area* without widening
 * its appearance, so the layout keeps its drawn precision while still being
 * easy to grab. The ratio is persisted per id, because a workspace someone has
 * arranged should come back the way they left it.
 *
 * Pointer events are captured on the divider rather than tracked on window, so
 * a fast drag that outruns the cursor does not drop the gesture. */
export function Split({
  id,
  orientation,
  initial = 0.5,
  min = 0.2,
  max = 0.8,
  first,
  second,
  collapsed,
}: {
  /** Storage key for the remembered ratio. */
  id: string;
  orientation: "horizontal" | "vertical";
  initial?: number;
  min?: number;
  max?: number;
  first: ReactNode;
  second: ReactNode;
  /** Hide one side entirely, giving the other the full area. */
  collapsed?: "first" | "second" | null;
}) {
  const storageKey = `tandem:split:${id}`;
  const [ratio, setRatio] = useState(() => {
    try {
      const stored = Number(localStorage.getItem(storageKey));
      if (Number.isFinite(stored) && stored >= min && stored <= max) return stored;
    } catch {
      /* fall through to the default */
    }
    return initial;
  });

  const wrapRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, String(ratio));
    } catch {
      /* a lost preference is not worth surfacing */
    }
  }, [ratio, storageKey]);

  const apply = useCallback(
    (clientX: number, clientY: number) => {
      const node = wrapRef.current;
      if (!node) return;
      const rect = node.getBoundingClientRect();
      const next =
        orientation === "horizontal"
          ? (clientX - rect.left) / rect.width
          : (clientY - rect.top) / rect.height;
      setRatio(Math.min(max, Math.max(min, next)));
    },
    [orientation, min, max],
  );

  function onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  }

  function onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (!dragging) return;
    apply(event.clientX, event.clientY);
  }

  function onPointerUp(event: React.PointerEvent<HTMLDivElement>) {
    event.currentTarget.releasePointerCapture(event.pointerId);
    setDragging(false);
  }

  /** Keyboard resizing, so the layout is not mouse-only. */
  function onKeyDown(event: React.KeyboardEvent) {
    const step = event.shiftKey ? 0.1 : 0.02;
    const back = orientation === "horizontal" ? "ArrowLeft" : "ArrowUp";
    const forward = orientation === "horizontal" ? "ArrowRight" : "ArrowDown";

    if (event.key === back) {
      event.preventDefault();
      setRatio((r) => Math.max(min, r - step));
    } else if (event.key === forward) {
      event.preventDefault();
      setRatio((r) => Math.min(max, r + step));
    } else if (event.key === "Home") {
      event.preventDefault();
      setRatio(initial);
    }
  }

  if (collapsed === "first") return <div className="split split--solo">{second}</div>;
  if (collapsed === "second") return <div className="split split--solo">{first}</div>;

  const percent = `${(ratio * 100).toFixed(3)}%`;

  return (
    <div
      className={`split split--${orientation}`}
      ref={wrapRef}
      data-dragging={dragging || undefined}
      style={
        orientation === "horizontal"
          ? { gridTemplateColumns: `${percent} auto 1fr` }
          : { gridTemplateRows: `${percent} auto 1fr` }
      }
    >
      <div className="split__pane">{first}</div>

      <div
        className="split__divider"
        role="separator"
        tabIndex={0}
        aria-orientation={orientation === "horizontal" ? "vertical" : "horizontal"}
        aria-valuenow={Math.round(ratio * 100)}
        aria-valuemin={Math.round(min * 100)}
        aria-valuemax={Math.round(max * 100)}
        aria-label="Resize panes"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onKeyDown={onKeyDown}
        onDoubleClick={() => setRatio(initial)}
      >
        <span className="split__grip" aria-hidden="true" />
      </div>

      <div className="split__pane">{second}</div>
    </div>
  );
}
