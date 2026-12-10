import { useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { FiAlertCircle, FiCheck, FiX } from "react-icons/fi";

// One notification system for the whole app:
//   showError("Couldn't delete the file.");  showSuccess("Link copied");
// <Toaster /> (mounted once in App) renders them; each dismisses itself.

const DISMISS_AFTER_MS = { error: 7000, success: 3500 };

let toasts = [];
let nextId = 1;
const listeners = new Set();

const emit = () => listeners.forEach((listener) => listener());

export const dismissToast = (id) => {
  toasts = toasts.filter((toast) => toast.id !== id);
  emit();
};

const show = (tone, message) => {
  if (typeof message !== "string" || !message.trim()) return;
  const id = nextId++;
  // The same message twice in a row replaces itself instead of stacking.
  toasts = [...toasts.filter((toast) => toast.message !== message), { id, tone, message }].slice(-3);
  emit();
  setTimeout(() => dismissToast(id), DISMISS_AFTER_MS[tone]);
};

export const showError = (message) => show("error", message);
export const showSuccess = (message) => show("success", message);

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function Toaster() {
  const items = useSyncExternalStore(subscribe, () => toasts);
  return (
    <div className="toast-stack" aria-live="polite">
      <AnimatePresence initial={false}>
        {items.map((toast) => (
          <motion.div
            key={toast.id}
            layout
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            className={`toast toast-${toast.tone}`}
            role={toast.tone === "error" ? "alert" : "status"}
          >
            {toast.tone === "error" ? <FiAlertCircle size={18} /> : <FiCheck size={18} />}
            <span>{toast.message}</span>
            <button type="button" onClick={() => dismissToast(toast.id)} className="toast-close" aria-label="Dismiss">
              <FiX />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
