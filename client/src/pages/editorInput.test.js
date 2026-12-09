import assert from "node:assert/strict";
import test from "node:test";
import { EditorState } from "@codemirror/state";
import { normalizeSmartQuotes, straightQuoteInput } from "./editorInput.js";

const applyInput = (text, userEvent) => {
  const state = EditorState.create({
    doc: "",
    extensions: [straightQuoteInput],
  });
  return state.update({
    changes: { from: 0, insert: text },
    userEvent,
  }).state.doc.toString();
};

test("normalizes curly quotes in direct typing", () => {
  assert.equal(normalizeSmartQuotes("\u201chello\u201d and \u2018world\u2019"), "\"hello\" and 'world'");
  assert.equal(applyInput("\u201chello\u201d", "input.type"), '"hello"');
});

test("preserves pasted Unicode punctuation", () => {
  assert.equal(applyInput("\u201chello\u201d", "input.paste"), "\u201chello\u201d");
});

test("does not rewrite IME composition", () => {
  assert.equal(applyInput("\u201chello\u201d", "input.type.compose"), "\u201chello\u201d");
});
