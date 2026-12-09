import { useEffect, useRef, useState } from "react";
import { useSocketEvents } from "./useSocketEvents";

export function useSessionChat({ socket, socketRef, socketProjectId, user }) {
  const [sessionChatOpen, setSessionChatOpen] = useState(false);
  const [sessionChatMessages, setSessionChatMessages] = useState([]);
  const [sessionChatInput, setSessionChatInput] = useState("");
  // Messages from others that arrived while the panel was closed.
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const sessionChatBodyRef = useRef(null);

  // Auto-scroll the session chat panel when new messages arrive
  useEffect(() => {
    if (sessionChatBodyRef.current) {
      sessionChatBodyRef.current.scrollTo({ top: sessionChatBodyRef.current.scrollHeight, behavior: "smooth" });
    }
  }, [sessionChatMessages]);

  useEffect(() => {
    if (sessionChatOpen) setUnreadChatCount(0);
  }, [sessionChatOpen]);

  const handleSessionChat = (data) => {
    if (!data?.message || !data?.userName) return;
    if (!sessionChatOpen && data.userId !== user?.id) setUnreadChatCount((count) => count + 1);
    setSessionChatMessages((prev) => [
      ...prev,
      {
        userId: data.userId,
        userName: data.userName,
        message: data.message,
        timestamp: data.timestamp || new Date().toISOString(),
        isOwn: data.userId === user?.id,
      },
    ]);
  };

  useSocketEvents(socket, {
    session_chat: handleSessionChat,
  });

  const sendSessionChatMessage = () => {
    const msg = sessionChatInput.trim();
    if (!msg || !socketRef.current?.connected || !socketProjectId) return;
    socketRef.current.emit("session_chat", { projectId: socketProjectId, message: msg });
    setSessionChatInput("");
  };

  return {
    sessionChatOpen,
    setSessionChatOpen,
    sessionChatMessages,
    unreadChatCount,
    sessionChatInput,
    setSessionChatInput,
    sessionChatBodyRef,
    sendSessionChatMessage,
  };
}
