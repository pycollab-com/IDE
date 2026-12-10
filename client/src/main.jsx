import React from "react";
import ReactDOM from "react-dom/client";
import { HashRouter } from "react-router-dom";
import { MotionConfig } from "framer-motion";
import App from "./App";
import { installErrorTracking } from "./analytics";
import "./base.css";
import "./index.css";
import "./ide-overrides.css";

// Visit counting is for website visitors; desktop launches only report errors.
installErrorTracking();

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    {/* reducedMotion="user" makes every framer-motion animation honour the OS setting. */}
    <MotionConfig reducedMotion="user">
      <HashRouter>
        <App />
      </HashRouter>
    </MotionConfig>
  </React.StrictMode>
);
