import { useEffect, useRef } from "react";
import { EditorState, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, indentOnInput, indentUnit } from "@codemirror/language";
import { autocompletion, closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { python } from "@codemirror/lang-python";
import { javascript } from "@codemirror/lang-javascript";
import { yCollab } from "y-codemirror.next";
import type * as Y from "yjs";
import type { RemoteCursor, RoomSocket } from "../../lib/room-socket";
import { hueFor } from "../ui/primitives";
import { editorHighlight, editorTheme } from "./editor-theme";
import "./CodeEditor.css";

/* ──────────────────────────────────────────────────────────────────────────
   The shared editor.

   Text lives in a Y.Text owned by RoomSocket, and `yCollab` binds it to
   CodeMirror: local keystrokes become Yjs updates, remote updates become
   CodeMirror transactions. Because the CRDT is the source of truth there is no
   "last write wins" and no conflict resolution to get wrong — two people can
   type in the same line at the same time.

   Awareness is passed as null on purpose. y-codemirror's own selection layer
   needs a y-protocols Awareness instance and a provider to carry it; the
   backend instead relays a plain `cursor` message, so remote carets are drawn
   here from that, via the StateField below.
   ────────────────────────────────────────────────────────────────────────── */

const setRemoteCursors = StateEffect.define<RemoteCursor[]>();

/** A caret plus a name tag for one remote participant. */
class CaretWidget extends WidgetType {
  constructor(
    private readonly name: string,
    private readonly hue: number,
  ) {
    super();
  }

  // Two carets for the same person at the same spot are interchangeable, so
  // CodeMirror can skip redrawing them.
  override eq(other: CaretWidget) {
    return other.name === this.name && other.hue === this.hue;
  }

  toDOM() {
    const wrap = document.createElement("span");
    wrap.className = "cm-tandem-caret";
    wrap.style.setProperty("--caret-hue", `${this.hue}deg`);

    const tag = document.createElement("span");
    tag.className = "cm-tandem-caret__tag";
    tag.textContent = this.name;
    wrap.appendChild(tag);

    return wrap;
  }

  override ignoreEvent() {
    return false;
  }
}

const remoteCursorField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, transaction) {
    for (const effect of transaction.effects) {
      if (!effect.is(setRemoteCursors)) continue;

      const builder = new RangeSetBuilder<Decoration>();
      const docLength = transaction.state.doc.length;

      // Sorted because RangeSetBuilder requires ascending positions.
      const sorted = [...effect.value]
        .filter((cursor) => cursor.head != null)
        .map((cursor) => ({
          ...cursor,
          // A cursor may arrive for a position that no longer exists if the
          // document shrank before the message did.
          head: Math.min(Math.max(cursor.head!, 0), docLength),
          anchor: cursor.anchor == null ? null : Math.min(Math.max(cursor.anchor, 0), docLength),
        }))
        .sort((a, b) => a.head - b.head);

      for (const cursor of sorted) {
        const hue = hueFor(cursor.participantId);

        if (cursor.anchor != null && cursor.anchor !== cursor.head) {
          const from = Math.min(cursor.anchor, cursor.head);
          const to = Math.max(cursor.anchor, cursor.head);
          builder.add(
            from,
            to,
            Decoration.mark({
              class: "cm-tandem-selection",
              attributes: { style: `--caret-hue:${hue}deg` },
            }),
          );
        }

        builder.add(
          cursor.head,
          cursor.head,
          Decoration.widget({ widget: new CaretWidget(cursor.displayName, hue), side: 1 }),
        );
      }

      return builder.finish();
    }

    return transaction.docChanged ? decorations.map(transaction.changes) : decorations;
  },
  provide: (field) => EditorView.decorations.from(field),
});

function languageExtension(language: string) {
  if (language === "javascript" || language === "typescript") {
    return javascript({ typescript: language === "typescript" });
  }
  // Python is the only language Submit can grade, and the common case here.
  return python();
}

export function CodeEditor({
  socket,
  language,
  onCursor,
  cursors,
  readOnly = false,
}: {
  socket: RoomSocket;
  language: string;
  onCursor: (anchor: number | null, head: number | null) => void;
  cursors: Map<string, RemoteCursor>;
  readOnly?: boolean;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onCursorRef = useRef(onCursor);
  onCursorRef.current = onCursor;

  /* Build the view once per room/language. The Y.Text is stable across
     reconnects, so the editor is never remounted by a dropped socket. */
  useEffect(() => {
    if (!hostRef.current) return;

    const ytext: Y.Text = socket.editorText;

    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: ytext.toString(),
        extensions: [
          lineNumbers(),
          highlightActiveLine(),
          highlightActiveLineGutter(),
          drawSelection(),
          rectangularSelection(),
          bracketMatching(),
          closeBrackets(),
          indentOnInput(),
          indentUnit.of("    "),
          autocompletion(),
          history(),
          keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
          languageExtension(language),
          editorTheme,
          editorHighlight,
          remoteCursorField,
          // null awareness: remote carets come from the backend's cursor
          // protocol instead, drawn by remoteCursorField above.
          yCollab(ytext, null),
          EditorView.editable.of(!readOnly),
          EditorView.updateListener.of((update) => {
            if (update.selectionSet || update.focusChanged) {
              const range = update.state.selection.main;
              onCursorRef.current(range.anchor, range.head);
            }
          }),
        ],
      }),
    });

    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [socket, language, readOnly]);

  /* Push remote cursor positions in as an effect rather than rebuilding the
     editor, so a cursor move never costs a re-render of the document. */
  useEffect(() => {
    viewRef.current?.dispatch({ effects: setRemoteCursors.of([...cursors.values()]) });
  }, [cursors]);

  return <div className="editor" ref={hostRef} />;
}

/** Replace the whole document in one transaction — used when loading starter
 *  code. Goes through the CRDT, so everyone in the room sees it. */
export function replaceEditorContents(socket: RoomSocket, next: string): void {
  const ytext = socket.editorText;
  socket.editorDoc.transact(() => {
    ytext.delete(0, ytext.length);
    ytext.insert(0, next);
  });
}
