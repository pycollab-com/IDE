import { useEffect, useLayoutEffect, useRef, useState } from "react";

const EDITOR_MOBILE_MEDIA_QUERY =
  "(max-width: 768px), (hover: none) and (pointer: coarse) and (max-width: 1180px)";
const EDITOR_SIDEBAR_WIDTH_STORAGE_KEY = "pycollab.editor.sidebarWidth";
const EDITOR_TERMINAL_HEIGHT_STORAGE_KEY = "pycollab.editor.terminalHeight";
const DEFAULT_EDITOR_SIDEBAR_WIDTH = 300;
const MIN_EDITOR_SIDEBAR_WIDTH = 260;
const MAX_EDITOR_SIDEBAR_WIDTH = 460;
const DEFAULT_TERMINAL_HEIGHT = 340;
const MIN_TERMINAL_HEIGHT = 220;
const MAX_TERMINAL_HEIGHT = 520;

const clampNumber = (value, min, max) => Math.min(max, Math.max(min, value));

// Storage can be blocked (private browsing, site settings); the editor then
// starts at the defaults and keeps resized dimensions in memory.
const readStoredEditorDimension = (key, fallback, min, max) => {
  try {
    const stored = window.localStorage.getItem(key);
    const parsed = stored === null ? NaN : Number(stored);
    return Number.isFinite(parsed) ? clampNumber(parsed, min, max) : fallback;
  } catch {
    return fallback;
  }
};

const storeEditorDimension = (key, value) => {
  try {
    window.localStorage.setItem(key, String(Math.round(value)));
  } catch {
    // Not persisted; the in-memory size still applies.
  }
};

export function useEditorLayout() {
  const editorShellRef = useRef(null);
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== "undefined" ? !window.matchMedia(EDITOR_MOBILE_MEDIA_QUERY).matches : true
  );
  const [terminalOpen, setTerminalOpen] = useState(() =>
    typeof window !== "undefined" ? !window.matchMedia(EDITOR_MOBILE_MEDIA_QUERY).matches : true
  );
  const [sidebarWidth, setSidebarWidth] = useState(() =>
    readStoredEditorDimension(
      EDITOR_SIDEBAR_WIDTH_STORAGE_KEY,
      DEFAULT_EDITOR_SIDEBAR_WIDTH,
      MIN_EDITOR_SIDEBAR_WIDTH,
      MAX_EDITOR_SIDEBAR_WIDTH
    )
  );
  const [terminalHeight, setTerminalHeight] = useState(() =>
    readStoredEditorDimension(
      EDITOR_TERMINAL_HEIGHT_STORAGE_KEY,
      DEFAULT_TERMINAL_HEIGHT,
      MIN_TERMINAL_HEIGHT,
      MAX_TERMINAL_HEIGHT
    )
  );
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia(EDITOR_MOBILE_MEDIA_QUERY).matches : false
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    storeEditorDimension(EDITOR_SIDEBAR_WIDTH_STORAGE_KEY, sidebarWidth);
  }, [sidebarWidth]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    storeEditorDimension(EDITOR_TERMINAL_HEIGHT_STORAGE_KEY, terminalHeight);
  }, [terminalHeight]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;

    const mediaQuery = window.matchMedia(EDITOR_MOBILE_MEDIA_QUERY);
    const onViewportChange = (event) => setIsMobileViewport(event.matches);

    setIsMobileViewport(mediaQuery.matches);
    mediaQuery.addEventListener("change", onViewportChange);

    return () => mediaQuery.removeEventListener("change", onViewportChange);
  }, []);

  useLayoutEffect(() => {
    const shell = editorShellRef.current;
    if (!shell || !isMobileViewport || typeof window === "undefined") return undefined;

    const viewport = window.visualViewport;
    let frameId = 0;
    const updateVisibleViewport = () => {
      window.cancelAnimationFrame(frameId);
      frameId = window.requestAnimationFrame(() => {
        const visibleHeight = Math.round(viewport?.height || window.innerHeight);
        const visibleTop = Math.round(viewport?.offsetTop || 0);
        const activeElement = shell.ownerDocument.activeElement;
        const codeEditorFocused = Boolean(activeElement?.closest?.(".cm-content"));
        const keyboardOpen =
          codeEditorFocused &&
          Boolean(viewport) &&
          window.innerHeight - viewport.height > 140;

        shell.style.setProperty("--mobile-viewport-height", `${visibleHeight}px`);
        shell.style.setProperty("--mobile-viewport-top", `${visibleTop}px`);
        shell.dataset.mobileCodeKeyboard = keyboardOpen ? "true" : "false";
      });
    };

    updateVisibleViewport();
    viewport?.addEventListener("resize", updateVisibleViewport);
    viewport?.addEventListener("scroll", updateVisibleViewport);
    window.addEventListener("resize", updateVisibleViewport);
    shell.addEventListener("focusin", updateVisibleViewport);
    shell.addEventListener("focusout", updateVisibleViewport);

    return () => {
      window.cancelAnimationFrame(frameId);
      viewport?.removeEventListener("resize", updateVisibleViewport);
      viewport?.removeEventListener("scroll", updateVisibleViewport);
      window.removeEventListener("resize", updateVisibleViewport);
      shell.removeEventListener("focusin", updateVisibleViewport);
      shell.removeEventListener("focusout", updateVisibleViewport);
      shell.style.removeProperty("--mobile-viewport-height");
      shell.style.removeProperty("--mobile-viewport-top");
      delete shell.dataset.mobileCodeKeyboard;
    };
  }, [isMobileViewport]);

  useEffect(() => {
    if (isMobileViewport) {
      setSidebarOpen(false);
    }
  }, [isMobileViewport]);

  const startSidebarResize = (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    const maxWidth = Math.min(MAX_EDITOR_SIDEBAR_WIDTH, Math.floor(window.innerWidth * 0.42));
    document.body.classList.add("resizing-editor-sidebar");

    const handlePointerMove = (moveEvent) => {
      const nextWidth = startWidth + moveEvent.clientX - startX;
      setSidebarWidth(clampNumber(nextWidth, MIN_EDITOR_SIDEBAR_WIDTH, maxWidth));
    };

    const stopResize = () => {
      document.body.classList.remove("resizing-editor-sidebar");
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", stopResize);
      window.removeEventListener("pointercancel", stopResize);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", stopResize);
    window.addEventListener("pointercancel", stopResize);
  };

  const startTerminalResize = (event) => {
    if (event.button !== 0 || !terminalOpen) return;
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = terminalHeight;
    const maxHeight = Math.min(MAX_TERMINAL_HEIGHT, Math.floor(window.innerHeight * 0.62));
    document.body.classList.add("resizing-editor-terminal");

    const handlePointerMove = (moveEvent) => {
      const nextHeight = startHeight + startY - moveEvent.clientY;
      setTerminalHeight(clampNumber(nextHeight, MIN_TERMINAL_HEIGHT, maxHeight));
    };

    const stopResize = () => {
      document.body.classList.remove("resizing-editor-terminal");
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", stopResize);
      window.removeEventListener("pointercancel", stopResize);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", stopResize);
    window.addEventListener("pointercancel", stopResize);
  };

  const terminalPanelHeight = isMobileViewport ? "min(42dvh, 300px)" : `${terminalHeight}px`;

  return {
    editorShellRef,
    isMobileViewport,
    sidebarOpen,
    setSidebarOpen,
    terminalOpen,
    setTerminalOpen,
    sidebarWidth,
    terminalPanelHeight,
    startSidebarResize,
    startTerminalResize,
  };
}
