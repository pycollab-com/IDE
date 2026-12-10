// First-party analytics. What is collected, and why, is listed on /privacy.
// Nothing here sends code, program output, file names or IP addresses.
import api from "./api";
import { getToken } from "./auth";
import { getDesktopAuthBridge } from "./utils/desktopAuthBridge";

const FIRST_TOUCH_KEY = "pycollab:firstTouch";
const VISIT_KEY = "pycollab:visitId";
// Set by index.html when it sends a signed-out visit to / on to /welcome.
const REDIRECTED_ENTRY_KEY = "pycollab:redirectedEntry";
const MAX_ERRORS_PER_PAGE = 5;

// Storage can be blocked (private modes, strict cookie settings), and then even
// reading window.localStorage throws. Attribution is best effort, so every
// access goes through these and fails quietly.
const storageGet = (kind, key) => {
  try {
    return window[kind].getItem(key);
  } catch {
    return null;
  }
};

const storageSet = (kind, key, value) => {
  try {
    if (value == null) window[kind].removeItem(key);
    else window[kind].setItem(key, value);
  } catch {
    // Ignored: see above.
  }
};

const readJson = (kind, key) => {
  try {
    return JSON.parse(storageGet(kind, key));
  } catch {
    return null;
  }
};

const writeJson = (kind, key, value) => storageSet(kind, key, JSON.stringify(value));

// Visits are counted only when the browser hasn't asked not to be tracked.
const trackingDeclined = () => navigator.globalPrivacyControl === true || navigator.doNotTrack === "1";

const browserTimezone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
};

export const browserContext = () => ({
  timezone: browserTimezone(),
  locale: (navigator.language || "").slice(0, 16) || null,
});

const currentTouch = (redirectedEntry) => {
  const url = new URL(window.location.href);
  const params = url.searchParams;
  return {
    landing_path: redirectedEntry?.path ?? url.pathname,
    referrer: (redirectedEntry ? redirectedEntry.referrer : document.referrer) || null,
    utm_source: params.get("utm_source"),
    utm_medium: params.get("utm_medium"),
    utm_campaign: params.get("utm_campaign"),
    ref: params.get("ref"),
  };
};

// Called once per page load: remembers where a logged-out visitor first came
// from, and counts one visit per browser tab session.
export function captureVisit() {
  const redirectedEntry = readJson("sessionStorage", REDIRECTED_ENTRY_KEY);
  storageSet("sessionStorage", REDIRECTED_ENTRY_KEY, null);
  if (getToken()) return;
  const touch = currentTouch(redirectedEntry);
  const firstTouch = readJson("localStorage", FIRST_TOUCH_KEY) || touch;
  writeJson("localStorage", FIRST_TOUCH_KEY, firstTouch);
  if (storageGet("sessionStorage", VISIT_KEY) || trackingDeclined()) return;
  api
    .post("/analytics/visits", { ...touch, ...browserContext() })
    .then((res) => {
      storageSet("sessionStorage", VISIT_KEY, res.data.id);
      if (!firstTouch.visit_id) writeJson("localStorage", FIRST_TOUCH_KEY, { ...firstTouch, visit_id: res.data.id });
    })
    .catch(() => {});
}

export function markRegisterView() {
  const visitId = storageGet("sessionStorage", VISIT_KEY);
  if (visitId) api.post(`/analytics/visits/${visitId}/register-view`).catch(() => {});
}

// Sent with a signup so the account records how its owner found PyCollab.
export function signupAttribution() {
  const { visit_id: firstVisitId, ...firstTouch } = readJson("localStorage", FIRST_TOUCH_KEY) || {};
  return {
    visit_id: storageGet("sessionStorage", VISIT_KEY),
    first_visit_id: firstVisitId || null,
    first_touch: firstTouch.landing_path ? firstTouch : null,
    ...browserContext(),
    platform: getDesktopAuthBridge() || /Electron/.test(navigator.userAgent) ? "desktop_app" : "web",
  };
}

export function clearAttribution() {
  storageSet("localStorage", FIRST_TOUCH_KEY, null);
}

export function track(name, props = {}, projectId = null) {
  api.post("/analytics/events", { name, props, project_id: projectId }).catch(() => {});
}

const routeOf = (path) =>
  path
    .replace(/^\/(share|users|projects|messages)\/[^/]+/, "/$1/:id")
    .replace(/^\/app\/.+/, "/app/*")
    .slice(0, 64);

let errorsSent = 0;

export function reportClientError(kind, error) {
  if (errorsSent >= MAX_ERRORS_PER_PAGE) return;
  errorsSent += 1;
  const name = typeof error?.name === "string" && /^[A-Za-z_][A-Za-z0-9_.]{0,63}$/.test(error.name) ? error.name : undefined;
  // The desktop app routes with the hash (#/projects/…), so report that path when present.
  const path = window.location.hash.startsWith("#/") ? window.location.hash.slice(1).split("?")[0] : window.location.pathname;
  track("client_error", { kind, name, route: routeOf(path) });
}

export function installErrorTracking() {
  window.addEventListener("error", (event) => reportClientError("error", event.error));
  window.addEventListener("unhandledrejection", (event) => reportClientError("unhandledrejection", event.reason));
}
