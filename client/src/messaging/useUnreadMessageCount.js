import { useEffect, useRef, useState } from "react";
import api from "../api";
import { connectMessagingSocket } from "./messagingSocket";

const REFRESH_EVENTS = ["message:new", "conversation:new", "conversation:accepted", "conversation:removed"];

// Unread messages plus pending requests, for the nav badge. `refreshKey` lets the
// caller re-count (e.g. on navigation, after reading a conversation). `enabled`
// is false while the desktop app is offline, so no socket is opened to retry.
export default function useUnreadMessageCount(refreshKey, enabled = true) {
  const [count, setCount] = useState(0);
  // Refreshes can overlap (socket events, focus); only the newest one may set the count.
  const latestRequest = useRef(0);

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    const refresh = async () => {
      const request = ++latestRequest.current;
      try {
        const [inbox, requests] = await Promise.all([api.get("/messages/inbox"), api.get("/messages/requests")]);
        if (cancelled || request !== latestRequest.current) return;
        const unread = inbox.data.reduce((total, conversation) => total + (conversation.unread_count || 0), 0);
        setCount(unread + requests.data.length);
      } catch {
        // The badge is a hint; a failed count just leaves the last value.
      }
    };

    refresh();
    const socket = connectMessagingSocket();
    REFRESH_EVENTS.forEach((event) => socket?.on(event, refresh));
    window.addEventListener("focus", refresh);
    return () => {
      cancelled = true;
      REFRESH_EVENTS.forEach((event) => socket?.off(event, refresh));
      window.removeEventListener("focus", refresh);
    };
  }, [refreshKey, enabled]);

  return count;
}
