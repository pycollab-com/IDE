import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const focusableIn = (element) => (element ? [...element.querySelectorAll(FOCUSABLE)] : []);

// A dialog over a dimmed backdrop. Focus moves in on open, Tab stays inside,
// Escape or a backdrop click calls onClose (omit it to keep the dialog open, e.g.
// while busy), and focus returns to whatever opened it.
export default function Modal({ open, onClose, label, className, overlayClassName = "", children }) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className={`modal-overlay ${overlayClassName}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(event) => event.target === event.currentTarget && onClose?.()}
        >
          <ModalCard onClose={onClose} label={label} className={className}>
            {children}
          </ModalCard>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function ModalCard({ onClose, label, className, children }) {
  const cardRef = useRef(null);
  // Read before children mount: an autoFocus input inside would move focus first.
  const [opener] = useState(() => document.activeElement);

  useEffect(() => {
    const card = cardRef.current;
    if (card && !card.contains(document.activeElement)) {
      (focusableIn(card)[0] || card).focus();
    }
    return () => opener?.focus?.();
  }, [opener]);

  const handleKeyDown = (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose?.();
      return;
    }
    if (event.key !== "Tab") return;
    const items = focusableIn(cardRef.current);
    if (items.length === 0) {
      event.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <motion.div
      ref={cardRef}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabIndex={-1}
      className={className}
      initial={{ opacity: 0, y: 12, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 12, scale: 0.98 }}
      transition={{ duration: 0.18 }}
      onKeyDown={handleKeyDown}
    >
      {children}
    </motion.div>
  );
}
