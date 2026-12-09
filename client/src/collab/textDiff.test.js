import assert from "node:assert/strict";
import test from "node:test";
import { ChangeSet, Text } from "@codemirror/state";
import { minimalReplacement, rebaseLocalChanges } from "./textDiff.js";

const roundTrip = (from, to) =>
  ChangeSet.of([minimalReplacement(from, to)], from.length).apply(Text.of(from.split("\n"))).toString();

test("replaces only the differing middle", () => {
  assert.deepEqual(minimalReplacement("print(1)\n", "print(42)\n"), { from: 6, to: 7, insert: "42" });
  assert.deepEqual(minimalReplacement("same", "same"), { from: 4, to: 4, insert: "" });
});

test("handles insertions, deletions and empty documents", () => {
  for (const [from, to] of [
    ["abc", "abXc"],
    ["abXc", "abc"],
    ["", "new"],
    ["old", ""],
    ["x = 1\ny = 2\n", "x = 1\ny = 3\nz = 4\n"],
  ]) {
    assert.equal(roundTrip(from, to), to);
  }
});

test("never splits a surrogate pair", () => {
  const before = "a\u{1F40D}b";
  const after = "a\u{1F40E}b";
  assert.deepEqual(minimalReplacement(before, after), { from: 1, to: 3, insert: "\u{1F40E}" });
  assert.equal(roundTrip(before, after), after);
});

test("rebasing keeps both the server's newer edit and the unsent local edit", () => {
  const base = Text.of(["# notes", "print(1)"]);
  // Locally we appended a line that never reached the server...
  const local = ChangeSet.of([{ from: base.length, insert: "\n# mine" }], base.length);
  const localDoc = local.apply(base);
  // ...while someone else edited the same end of the file.
  const serverText = "# notes\nprint(1) # theirs";
  const { remoteOverLocal, localOverRemote } = rebaseLocalChanges(base, local, serverText);
  const fromLocal = remoteOverLocal.apply(localDoc).toString();
  const fromServer = localOverRemote.apply(Text.of(serverText.split("\n"))).toString();
  assert.equal(fromLocal, fromServer);
  assert.ok(fromLocal.includes("# theirs"));
  assert.ok(fromLocal.includes("# mine"));
});

test("rebasing keeps a local edit made between two server edits", () => {
  const base = Text.of(["first", "middle", "last"]);
  // Locally "middle" became "MIDDLE"...
  const local = ChangeSet.of([{ from: 6, to: 12, insert: "MIDDLE" }], base.length);
  const localDoc = local.apply(base);
  // ...while the server edited the lines on either side.
  const serverText = "first!\nmiddle\nlast!";
  const { remoteOverLocal, localOverRemote } = rebaseLocalChanges(base, local, serverText);
  const fromLocal = remoteOverLocal.apply(localDoc).toString();
  assert.equal(fromLocal, "first!\nMIDDLE\nlast!");
  assert.equal(localOverRemote.apply(Text.of(serverText.split("\n"))).toString(), fromLocal);
});
