import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

/* The editor is styled entirely from the design tokens, so it inherits both
   themes and never looks bolted on. CodeMirror needs real CSS values rather
   than custom properties in a few places (selection layers especially), so
   those read from the token via `var()` where it works and fall back to a
   token-derived colour where it does not. */

export const editorTheme = EditorView.theme({
  "&": {
    height: "100%",
    backgroundColor: "var(--bg-panel)",
    color: "var(--fg)",
    fontSize: "var(--text-sm)",
  },
  ".cm-scroller": {
    fontFamily: "var(--font-mono)",
    lineHeight: "1.65",
    overscrollBehavior: "contain",
  },
  ".cm-content": {
    padding: "var(--s-3) 0",
    caretColor: "var(--accent)",
  },
  ".cm-gutters": {
    backgroundColor: "var(--bg-sunken)",
    color: "var(--fg-faint)",
    border: "none",
    borderRight: "1px solid var(--line)",
    fontVariantNumeric: "tabular-nums",
  },
  ".cm-lineNumbers .cm-gutterElement": {
    padding: "0 var(--s-3) 0 var(--s-4)",
    minWidth: "2.5ch",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "var(--bg-raised)",
    color: "var(--fg-muted)",
  },
  ".cm-activeLine": {
    backgroundColor: "color-mix(in srgb, var(--bg-raised) 55%, transparent)",
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeft: "2px solid var(--accent)",
  },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: "var(--selection)",
  },
  ".cm-selectionMatch": {
    backgroundColor: "color-mix(in srgb, var(--accent) 14%, transparent)",
    outline: "1px solid color-mix(in srgb, var(--accent) 35%, transparent)",
  },
  ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
    backgroundColor: "color-mix(in srgb, var(--accent) 18%, transparent)",
    outline: "1px solid var(--accent-dim)",
    color: "inherit",
  },
  ".cm-nonmatchingBracket": {
    color: "var(--fail)",
  },
  ".cm-foldPlaceholder": {
    backgroundColor: "var(--bg-active)",
    border: "1px solid var(--line-strong)",
    color: "var(--fg-muted)",
    borderRadius: "var(--radius)",
    padding: "0 4px",
  },
  ".cm-panels": {
    backgroundColor: "var(--bg-raised)",
    color: "var(--fg)",
    borderTop: "1px solid var(--line)",
  },
  ".cm-searchMatch": {
    backgroundColor: "color-mix(in srgb, var(--warn) 25%, transparent)",
    outline: "1px solid var(--warn)",
  },
  ".cm-searchMatch.cm-searchMatch-selected": {
    backgroundColor: "color-mix(in srgb, var(--accent) 30%, transparent)",
  },
  ".cm-tooltip": {
    backgroundColor: "var(--bg-raised)",
    border: "1px solid var(--line-strong)",
    borderRadius: "var(--radius)",
    color: "var(--fg)",
  },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "var(--accent-wash)",
    color: "var(--accent)",
  },
  ".cm-tooltip-autocomplete > ul > li": {
    fontFamily: "var(--font-mono)",
    fontSize: "var(--text-xs)",
  },
});

/* Syntax colours. Deliberately restrained: four hues plus the accent, so code
   reads as structured text rather than a Christmas tree. Lime is reserved for
   definitions, which is where the eye should land first. */
export const editorHighlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [t.keyword, t.moduleKeyword, t.controlKeyword], color: "var(--kw)" },
    { tag: [t.definitionKeyword, t.operatorKeyword], color: "var(--kw)", fontWeight: "500" },
    { tag: [t.definition(t.variableName), t.function(t.definition(t.variableName))], color: "var(--def)", fontWeight: "500" },
    { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "var(--fn)" },
    { tag: [t.className, t.typeName, t.namespace], color: "var(--type)" },
    { tag: [t.string, t.special(t.string), t.regexp], color: "var(--str)" },
    { tag: [t.number, t.bool, t.null, t.atom], color: "var(--num)" },
    { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: "var(--cmt)", fontStyle: "italic" },
    { tag: [t.operator, t.punctuation, t.separator, t.bracket], color: "var(--punc)" },
    { tag: [t.propertyName, t.attributeName], color: "var(--prop)" },
    { tag: [t.variableName], color: "var(--fg)" },
    { tag: t.self, color: "var(--kw)", fontStyle: "italic" },
    { tag: [t.invalid], color: "var(--fail)" },
    { tag: [t.strong], fontWeight: "700" },
    { tag: [t.emphasis], fontStyle: "italic" },
  ]),
);
