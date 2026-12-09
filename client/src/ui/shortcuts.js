// Keyboard shortcuts shared across pages, with the label shown in tooltips.

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export const MOD_KEY_LABEL = isMac ? "⌘" : "Ctrl+";

const hasMod = (event) => event.metaKey || event.ctrlKey;

// Our shortcuts win: listeners are registered in the capture phase, and this stops
// the browser default (print, bookmarks…) and any editor keymap from also acting.
// OS-reserved chords (Cmd+Tab, Cmd+Q, Cmd+W…) never reach the page at all.
export const claimShortcut = (event) => {
  event.preventDefault();
  event.stopPropagation();
};

// Same chord as VS Code's "toggle sidebar".
export const isSidebarShortcut = (event) => hasMod(event) && !event.shiftKey && event.key.toLowerCase() === "b";
export const SIDEBAR_SHORTCUT_LABEL = `${MOD_KEY_LABEL}B`;

export const isGoToFileShortcut = (event) => hasMod(event) && !event.shiftKey && event.key.toLowerCase() === "p";
export const GO_TO_FILE_SHORTCUT_LABEL = `${MOD_KEY_LABEL}P`;

export const isProjectSearchShortcut = (event) => hasMod(event) && event.shiftKey && event.key.toLowerCase() === "f";
export const PROJECT_SEARCH_SHORTCUT_LABEL = `${MOD_KEY_LABEL}${isMac ? "⇧" : "Shift+"}F`;

export const isRunShortcut = (event) => hasMod(event) && event.key === "Enter";
export const RUN_SHORTCUT_LABEL = `${MOD_KEY_LABEL}${isMac ? "↵" : "Enter"}`;
