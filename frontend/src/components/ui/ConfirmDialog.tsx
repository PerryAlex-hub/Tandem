import { useCallback, useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { Button, Label } from "./primitives";
import "./ConfirmDialog.css";

/* A confirmation the app draws itself.

   window.confirm blocks the whole tab, cannot be styled, and in a room where
   the other person is still typing it freezes the socket's own event loop
   along with everything else. This asks the same question in the app's own
   voice, and leaves the room running while it is open. */

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  tone = "default",
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** "danger" for anything that throws work away. */
  tone?: "default" | "danger";
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  // Where focus was before this opened, so it can be handed back.
  const restoreRef = useRef<Element | null>(null);

  useEffect(() => {
    if (!open) return;
    restoreRef.current = document.activeElement;
    confirmRef.current?.focus();
    return () => {
      // Returning focus to the editor would steal the caret, so it only goes
      // back to the control that opened this -- a select or a button.
      const previous = restoreRef.current;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [open]);

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
        return;
      }
      if (event.key !== "Tab") return;

      // Keep Tab inside the dialog: with two buttons, that is a wrap at each
      // end rather than a general focus trap.
      const focusable = panelRef.current?.querySelectorAll<HTMLElement>("button");
      if (!focusable || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    },
    [onCancel],
  );

  if (!open) return null;

  return (
    <div className="confirm" onKeyDown={onKeyDown}>
      <button
        className="confirm__scrim"
        onClick={onCancel}
        tabIndex={-1}
        aria-hidden="true"
      />
      <div
        className="confirm__panel"
        ref={panelRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-body"
      >
        <header className="confirm__head">
          <Label className="confirm__title">
            <span id="confirm-title">{title}</span>
          </Label>
        </header>

        <div className="confirm__body" id="confirm-body">
          {body}
        </div>

        <footer className="confirm__foot">
          <Button variant="ghost" onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button
            variant={tone === "danger" ? "danger" : "primary"}
            onClick={onConfirm}
            ref={confirmRef}
          >
            {confirmLabel}
          </Button>
        </footer>
      </div>
    </div>
  );
}
