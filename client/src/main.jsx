import React from "react";
import ReactDOM from "react-dom/client";
import { HashRouter } from "react-router-dom";
import { GoogleOAuthProvider } from "@react-oauth/google";
import { MotionConfig } from "framer-motion";
import App from "./App";
import { installErrorTracking } from "./analytics";
import { GOOGLE_CLIENT_ID } from "./googleConfig";
import "./index.css";
import "./ide-overrides.css";

// Visit counting is for website visitors; desktop launches only report errors.
installErrorTracking();

const app = (
  // reducedMotion="user" makes every framer-motion animation honour the OS setting.
  <MotionConfig reducedMotion="user">
    <HashRouter>
      <App />
    </HashRouter>
  </MotionConfig>
);

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    {GOOGLE_CLIENT_ID ? <GoogleOAuthProvider clientId={GOOGLE_CLIENT_ID}>{app}</GoogleOAuthProvider> : app}
  </React.StrictMode>
);
