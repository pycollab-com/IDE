import { FiCheck, FiEye, FiLoader, FiWifiOff } from "react-icons/fi";

// Bottom bar: whether your edits have reached the server. The disconnect
// overlay over the editor owns the "what to do" message; this only reports state.
export default function EditorStatusBar({ editorDisconnected, hasUnsavedEdits, canEdit }) {
  const state = editorDisconnected
    ? { tone: "disconnected", icon: <FiWifiOff size={12} />, label: "Offline · reconnecting…" }
    : !canEdit
      ? { tone: "connected", icon: <FiEye size={12} />, label: "View only" }
      : hasUnsavedEdits
        ? { tone: "saving", icon: <FiLoader size={12} />, label: "Saving…" }
        : { tone: "connected", icon: <FiCheck size={12} />, label: "All changes saved" };

  return (
    <div className="editor-statusbar" role="status">
      <span className={`editor-statusbar-indicator ${state.tone}`}>
        {state.icon}
        {state.label}
      </span>
    </div>
  );
}
