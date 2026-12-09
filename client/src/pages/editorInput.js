import { EditorState, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

export const codeInputAttributes = EditorView.contentAttributes.of({
  "aria-label": "Python code editor",
  autocapitalize: "off",
  autocomplete: "off",
  autocorrect: "off",
  spellcheck: "false",
  writingsuggestions: "false",
  translate: "no",
  "data-gramm": "false",
  "data-gramm_editor": "false",
  "data-enable-grammarly": "false",
});

export const normalizeSmartQuotes = (text) =>
  text
    .replace(/[\u2018\u2019\u201a\u201b]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f]/g, '"');

// Mobile Safari can still emit smart punctuation for contenteditable even
// when its correction attributes are disabled. Normalize only direct typing,
// before collaboration serializes the change. Paste and remote edits retain
// their original Unicode, and composition is left entirely to the IME.
export const straightQuoteInput = EditorState.transactionFilter.of((transaction) => {
  if (!transaction.docChanged) return transaction;
  const userEvent = transaction.annotation(Transaction.userEvent) || "";
  if (userEvent.includes("compose")) return transaction;
  if (userEvent !== "input" && !userEvent.startsWith("input.type")) return transaction;

  const corrections = [];
  transaction.changes.iterChanges((_fromA, _toA, fromB, toB, inserted) => {
    const text = inserted.toString();
    const normalized = normalizeSmartQuotes(text);
    if (normalized !== text) {
      corrections.push({ from: fromB, to: toB, insert: normalized });
    }
  });

  return corrections.length
    ? [transaction, { changes: corrections, sequential: true }]
    : transaction;
});
