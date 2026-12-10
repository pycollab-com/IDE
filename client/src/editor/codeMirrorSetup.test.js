import assert from "node:assert/strict";
import test from "node:test";
import { EditorState } from "@codemirror/state";
import { escapePythonIndent } from "./codeMirrorSetup.js";

const dedent = (doc, cursor = doc.length) => {
  let state = EditorState.create({ doc, selection: { anchor: cursor } });
  const view = {
    get state() {
      return state;
    },
    dispatch: (spec) => {
      state = state.update(spec).state;
    },
  };
  const handled = escapePythonIndent(view);
  return { handled, text: state.doc.toString() };
};

test("dedent removes one indent of spaces", () => {
  assert.deepEqual(dedent("        x = 1", 8), { handled: true, text: "    x = 1" });
  assert.deepEqual(dedent("  x", 2), { handled: true, text: "x" });
});

test("dedent removes one tab and never reaches into code", () => {
  assert.deepEqual(dedent("\t\tprint(x)", 2), { handled: true, text: "\tprint(x)" });
  assert.deepEqual(dedent("\tprint(x)"), { handled: true, text: "print(x)" });
});

test("dedent does nothing on an unindented line", () => {
  assert.deepEqual(dedent("print(x)"), { handled: false, text: "print(x)" });
});
