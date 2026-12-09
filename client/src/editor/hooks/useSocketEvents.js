import { useEffect, useLayoutEffect, useRef } from "react";

// Subscribes to socket events for the socket's lifetime. Each event calls the
// handler from the latest render, so handlers never act on stale props or state.
export function useSocketEvents(socket, handlers) {
  const handlersRef = useRef(handlers);
  useLayoutEffect(() => {
    handlersRef.current = handlers;
  });

  useEffect(() => {
    if (!socket) return undefined;
    const listeners = Object.keys(handlersRef.current).map((event) => {
      const listener = (...args) => handlersRef.current[event]?.(...args);
      socket.on(event, listener);
      return [event, listener];
    });
    return () => listeners.forEach(([event, listener]) => socket.off(event, listener));
  }, [socket]);
}
