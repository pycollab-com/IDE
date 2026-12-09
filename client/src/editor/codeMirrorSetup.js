import { completionStatus } from "@codemirror/autocomplete";
import { python } from "@codemirror/lang-python";
import { codeFolding, foldEffect, foldable, foldedRanges, indentUnit, unfoldEffect } from "@codemirror/language";
import { insertNewlineAndIndent, indentWithTab } from "@codemirror/commands";
import { EditorView, Decoration, GutterMarker, WidgetType, gutter, keymap } from "@codemirror/view";
import { EditorState, Prec, StateEffect, StateField } from "@codemirror/state";
import { codeInputAttributes, straightQuoteInput } from "../pages/editorInput.js";

const PYTHON_INDENT = "    ";
export const EDITOR_BASIC_SETUP = Object.freeze({
  lineNumbers: true,
  foldGutter: false,
  highlightActiveLine: true,
  autocompletion: false,
});

const lineIndent = (text) => text.match(/^[ \t]*/)?.[0].replace(/\t/g, PYTHON_INDENT) || "";

const codeBeforeComment = (text) => text.replace(/\s+#.*$/, "").trimEnd();

const shouldOpenPythonBlock = (text) => codeBeforeComment(text).endsWith(":");

const autocompleteIsOpen = (view) => completionStatus(view.state) !== null;

const insertPythonNewlineAndIndent = (view) => {
  if (autocompleteIsOpen(view)) return false;

  const selection = view.state.selection;
  if (selection.ranges.length !== 1 || !selection.main.empty) {
    return insertNewlineAndIndent(view);
  }

  const cursor = selection.main.head;
  const line = view.state.doc.lineAt(cursor);
  const beforeCursor = line.text.slice(0, cursor - line.from);
  const currentIndent = lineIndent(beforeCursor);
  const isBlankIndentedLine = line.text.trim() === "" && currentIndent.length > 0;
  const indent = isBlankIndentedLine
    ? currentIndent.slice(0, Math.max(0, currentIndent.length - PYTHON_INDENT.length))
    : currentIndent + (shouldOpenPythonBlock(beforeCursor) ? PYTHON_INDENT : "");

  view.dispatch({
    changes: {
      from: cursor,
      to: cursor,
      insert: `\n${indent}`,
    },
    selection: { anchor: cursor + 1 + indent.length },
    userEvent: "input",
  });
  return true;
};

export const escapePythonIndent = (view) => {
  if (autocompleteIsOpen(view)) return false;

  const selection = view.state.selection;
  if (selection.ranges.length !== 1 || !selection.main.empty) return false;

  const cursor = selection.main.head;
  const line = view.state.doc.lineAt(cursor);
  // Work on the raw whitespace: lineIndent() widens tabs, which would reach into code.
  const rawIndent = line.text.match(/^[ \t]*/)[0];
  const indentEnd = Math.min(rawIndent.length, cursor - line.from);
  // Remove one tab, or up to one indent's worth of spaces.
  let indentStart = indentEnd;
  if (rawIndent[indentEnd - 1] === "\t") {
    indentStart -= 1;
  } else {
    while (indentStart > 0 && indentEnd - indentStart < PYTHON_INDENT.length && rawIndent[indentStart - 1] === " ") {
      indentStart -= 1;
    }
  }
  if (indentStart === indentEnd) return false;
  const removeFrom = line.from + indentStart;
  const removeTo = line.from + indentEnd;

  view.dispatch({
    changes: { from: removeFrom, to: removeTo },
    selection: { anchor: cursor - (removeTo - removeFrom) },
    userEvent: "delete.dedent",
  });
  return true;
};

// StateEffect + StateField to paint remote cursors/selections
export const setRemoteCursors = StateEffect.define();
const remoteCursorField = StateField.define({
  create() {
    return Decoration.none;
  },
  update(value, tr) {
    value = value.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setRemoteCursors)) {
        const decorations = [];
        (e.value || []).forEach((cur) => {
          if (typeof cur.from === "number" && typeof cur.to === "number") {
            if (cur.from !== cur.to) {
              decorations.push(
                Decoration.mark({ attributes: { style: `background: ${cur.color}4D;` } }).range(cur.from, cur.to),
              );
            }
            decorations.push(
              Decoration.widget({ widget: new RemoteCursorWidget(cur.color, cur.label) }).range(cur.to),
            );
          }
        });
        value = Decoration.set(decorations, true);
      }
    }
    return value;
  },
  provide: (f) => EditorView.decorations.from(f),
});

class RemoteCursorWidget extends WidgetType {
  constructor(color, label) {
    super();
    this.color = color;
    this.label = label;
  }
  toDOM() {
    const wrap = document.createElement("span");
    wrap.style.position = "relative";
    wrap.style.pointerEvents = "none";
    wrap.setAttribute("aria-hidden", "true");
    const caret = document.createElement("span");
    caret.style.borderLeft = `2px solid ${this.color}`;
    caret.style.marginLeft = "-1px";
    caret.style.height = "1.2em";
    caret.style.display = "inline-block";
    caret.style.verticalAlign = "text-top";
    const bubble = document.createElement("span");
    bubble.textContent = this.label || "";
    bubble.style.position = "absolute";
    bubble.style.top = "-1.8em";
    bubble.style.left = "-2px";
    bubble.style.background = this.color;
    bubble.style.color = "#f7f7f2";
    bubble.style.padding = "4px 8px";
    bubble.style.borderRadius = "12px";
    bubble.style.fontSize = "11px";
    bubble.style.fontWeight = "600";
    bubble.style.whiteSpace = "nowrap";
    bubble.style.boxShadow = "0 2px 6px rgba(18, 17, 19, 0.2)";
    wrap.appendChild(caret);
    wrap.appendChild(bubble);
    return wrap;
  }
}

const getFoldedRangeAtLine = (state, line) => {
  let folded = null;
  foldedRanges(state).between(line.from, line.to, (from, to) => {
    if (!folded || folded.from > from) folded = { from, to };
  });
  return folded;
};

class CodeFoldingRibbonMarker extends GutterMarker {
  constructor(lines, folded) {
    super();
    this.lines = lines;
    this.folded = folded;
  }

  eq(other) {
    return other.lines === this.lines && other.folded === this.folded;
  }

  toDOM() {
    const marker = document.createElement("button");
    marker.type = "button";
    marker.className = `cm-code-fold-ribbon${this.folded ? " is-folded" : ""}`;
    marker.style.setProperty("--fold-ribbon-lines", String(this.lines));
    marker.setAttribute("aria-label", this.folded ? "Expand folded code" : "Collapse code block");
    marker.title = this.folded ? "Expand" : "Collapse";

    const rail = document.createElement("span");
    rail.className = "cm-code-fold-ribbon-rail";
    marker.appendChild(rail);
    return marker;
  }
}

const codeFoldingRibbon = gutter({
  class: "cm-code-fold-ribbon-gutter",
  lineMarker(view, line) {
    const foldedRange = getFoldedRangeAtLine(view.state, line);
    const range = foldable(view.state, line.from, line.to);
    if (!foldedRange && !range) return null;

    const endLine = view.state.doc.lineAt((foldedRange || range).to);
    const lineCount = Math.max(2, endLine.number - line.number + 1);
    return new CodeFoldingRibbonMarker(lineCount, Boolean(foldedRange));
  },
  domEventHandlers: {
    mousedown(view, line, event) {
      if (!(event.target instanceof Element) || !event.target.closest(".cm-code-fold-ribbon")) return false;
      event.preventDefault();
      const foldedRange = getFoldedRangeAtLine(view.state, line);
      const range = foldedRange || foldable(view.state, line.from, line.to);
      if (!range) return true;
      view.dispatch({
        effects: foldedRange ? unfoldEffect.of(foldedRange) : foldEffect.of(range),
        selection: { anchor: line.from },
        scrollIntoView: false,
      });
      view.focus();
      return true;
    },
  },
});

export const createEditorExtensions = ({ isMobileViewport, pythonIntelligenceExtensions }) => [
  indentUnit.of(PYTHON_INDENT),
  EditorState.tabSize.of(PYTHON_INDENT.length),
  python(),
  codeFolding(),
  ...(isMobileViewport ? [] : [codeFoldingRibbon]),
  keymap.of([indentWithTab]),
  Prec.highest(keymap.of([
    { key: "Enter", run: insertPythonNewlineAndIndent },
    { key: "Escape", run: escapePythonIndent },
  ])),
  ...pythonIntelligenceExtensions,
  codeInputAttributes,
  straightQuoteInput,
  EditorView.lineWrapping,
  remoteCursorField,
];
