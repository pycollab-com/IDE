import { diff } from "@codemirror/merge";
import { ChangeSet } from "@codemirror/state";

const isHighSurrogate = (code) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code) => code >= 0xdc00 && code <= 0xdfff;

// Smallest single-range change that turns `from` into `to`, as a CodeMirror
// change spec. Trims the common prefix/suffix and never splits a surrogate pair,
// so text outside the edited region (and selections in it) is left untouched.
export const minimalReplacement = (from, to) => {
  const max = Math.min(from.length, to.length);
  let start = 0;
  while (start < max && from.charCodeAt(start) === to.charCodeAt(start)) start += 1;
  if (start > 0 && isHighSurrogate(from.charCodeAt(start - 1))) start -= 1;

  let fromEnd = from.length;
  let toEnd = to.length;
  while (fromEnd > start && toEnd > start && from.charCodeAt(fromEnd - 1) === to.charCodeAt(toEnd - 1)) {
    fromEnd -= 1;
    toEnd -= 1;
  }
  if (fromEnd < from.length && isLowSurrogate(from.charCodeAt(fromEnd))) {
    fromEnd += 1;
    toEnd += 1;
  }
  return { from: start, to: fromEnd, insert: to.slice(start, toEnd) };
};

// Rebase unsent local edits onto the server's text. `local` applies to `base`
// (the last server-confirmed text); `serverText` is what the server holds now.
// Returns the change to apply to the local document and the local edits
// re-expressed against the server text, so both sides' edits survive.
export const rebaseLocalChanges = (base, local, serverText) => {
  // One range per server edit: a single replacement spanning them would also
  // rewrite the unchanged text between them and undo local edits there.
  const remote = ChangeSet.of(
    diff(base.toString(), serverText).map(({ fromA, toA, fromB, toB }) => ({
      from: fromA,
      to: toA,
      insert: serverText.slice(fromB, toB),
    })),
    base.length,
  );
  return {
    remoteOverLocal: remote.map(local),
    localOverRemote: local.map(remote, true),
  };
};
