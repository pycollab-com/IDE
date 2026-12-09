import { io } from "socket.io-client";
import { API_BASE } from "../api";
import { getToken } from "../auth";
import { browserContext, reportClientError } from "../analytics";

const PRESENCE_HEARTBEAT_MS = 25000;

let socket = null;
let heartbeatTimer = null;

// One messaging connection per signed-in tab, opened by the app shell so the
// user shows as online on every page, not just while Messages is open.
export function connectMessagingSocket() {
  if (socket) return socket;
  if (!getToken()) return null;
  socket = io(`${API_BASE}/messages`, {
    path: "/socket.io",
    transports: ["websocket"],
    // Read the token on every (re)connect so a rotated token is picked up.
    auth: (cb) => cb({ token: getToken(), tz: browserContext().timezone }),
  });
  socket.on("connect_error", (error) => reportClientError("socket_reconnect", error));
  const heartbeat = () => socket?.emit("presence:heartbeat");
  socket.on("connect", heartbeat);
  heartbeatTimer = setInterval(heartbeat, PRESENCE_HEARTBEAT_MS);
  return socket;
}

export function disconnectMessagingSocket() {
  clearInterval(heartbeatTimer);
  heartbeatTimer = null;
  socket?.disconnect();
  socket = null;
}
