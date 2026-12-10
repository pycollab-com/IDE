// The static /welcome page: markup and styles pre-rendered at build time
// (render.jsx), plus this script. No React.
import { captureVisit, installErrorTracking } from "../analytics";
import { playWhileVisible, trackOutboundClicks } from "../pages/landing/behaviour";

installErrorTracking();
captureVisit();
document.querySelectorAll(".pv video").forEach(playWhileVisible);
trackOutboundClicks(document.body);
