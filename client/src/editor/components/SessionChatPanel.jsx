import { motion, AnimatePresence } from "framer-motion";
import { FiAlertCircle, FiMessageSquare, FiSend, FiX } from "react-icons/fi";

export default function SessionChatPanel({ chat, isMobileViewport }) {
  const {
    sessionChatOpen,
    setSessionChatOpen,
    sessionChatMessages,
    sessionChatInput,
    setSessionChatInput,
    sessionChatBodyRef,
    sendSessionChatMessage,
  } = chat;

  return (
    <AnimatePresence>
      {sessionChatOpen && (
        <motion.aside
          className="ai-panel session-chat-panel"
          initial={isMobileViewport ? { x: "100%", opacity: 0 } : { width: 0, opacity: 0 }}
          animate={isMobileViewport ? { x: 0, opacity: 1 } : { width: 360, opacity: 1 }}
          exit={isMobileViewport ? { x: "100%", opacity: 0 } : { width: 0, opacity: 0 }}
          transition={{ duration: 0.25, ease: "circOut" }}
        >
          <div className="ai-panel-header session-chat-header">
            <div className="ai-panel-title">
              <FiMessageSquare size={16} />
              <strong>Project chat</strong>
            </div>
            <div className="ai-header-actions">
              <button className="icon-btn" onClick={() => setSessionChatOpen(false)} aria-label="Close project chat" title="Close project chat">
                <FiX size={16} />
              </button>
            </div>
          </div>

          <div className="session-chat-notice">
            <FiAlertCircle size={12} />
            <span>Only people in the project right now see these messages, and they disappear when you leave.</span>
          </div>

          <div className="ai-panel-body" ref={sessionChatBodyRef}>
            {sessionChatMessages.length === 0 && (
              <div className="ai-empty">
                <FiMessageSquare size={40} />
                <p>No messages yet.</p>
              </div>
            )}
            {sessionChatMessages.map((msg, idx) => (
              <div key={idx} className={`ai-msg session-chat-msg ai-msg-${msg.isOwn ? "user" : "assistant"}`}>
                <div className="ai-msg-label">
                  {msg.isOwn ? "You" : msg.userName}
                  <time className="session-chat-time" dateTime={msg.timestamp}>
                    {new Date(msg.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </time>
                </div>
                <div className="ai-msg-content">{msg.message}</div>
              </div>
            ))}
          </div>

          <div className="ai-panel-input">
            <input
              className="input ai-input"
              type="text"
              placeholder="Message everyone in the project…"
              aria-label="Message"
              value={sessionChatInput}
              onChange={(e) => setSessionChatInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  sendSessionChatMessage();
                }
              }}
            />
            <button
              className="icon-btn ai-send-btn"
              onClick={sendSessionChatMessage}
              disabled={!sessionChatInput.trim()}
              aria-label="Send"
              title="Send"
            >
              <FiSend size={16} />
            </button>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
