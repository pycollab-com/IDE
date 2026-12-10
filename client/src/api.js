import { getToken } from "./auth";

const normalizeBase = (value) => String(value || "").replace(/\/+$/, "");

const resolveDefaultApiBase = () => {
  if (typeof window === "undefined") {
    return "";
  }
  const { protocol, hostname, port } = window.location;
  const numericPort = Number(port);
  const isVitePort =
    numericPort === 4173 || (Number.isInteger(numericPort) && numericPort >= 5173 && numericPort <= 5199);
  if (isVitePort) {
    const host = hostname.includes(":") ? `[${hostname}]` : hostname;
    return `${protocol}//${host}:8000`;
  }
  return window.location.origin;
};

const resolveLocalApiBase = () => {
  if (typeof window === "undefined") {
    return "";
  }
  const queryValue = new URLSearchParams(window.location.search).get("localApiBase");
  if (queryValue) {
    return queryValue;
  }
  return window.location.origin;
};

const LOCAL_API_BASE = normalizeBase(import.meta.env.VITE_LOCAL_API_BASE || resolveLocalApiBase());
const IS_DESKTOP_RUNTIME = typeof window !== "undefined" && typeof window.pycollabDesktop !== "undefined";
const HOSTED_WEB_BASE = normalizeBase(
  import.meta.env.VITE_HOSTED_WEB_BASE ||
    import.meta.env.VITE_HOSTED_API_BASE ||
    import.meta.env.VITE_API_BASE ||
    "https://pycollab.com",
);
// The packaged app is served from the local service, so its own origin is never the hosted API.
const HOSTED_API_BASE = normalizeBase(
  import.meta.env.VITE_HOSTED_API_BASE ||
    import.meta.env.VITE_API_BASE ||
    (IS_DESKTOP_RUNTIME ? HOSTED_WEB_BASE : resolveDefaultApiBase()),
);
const DESKTOP_HOSTED_PROXY_BASE =
  IS_DESKTOP_RUNTIME && LOCAL_API_BASE ? `${LOCAL_API_BASE}/ide/hosted-proxy` : HOSTED_API_BASE;

const API_BASE = HOSTED_API_BASE;

export const isBannedDetail = (detail) =>
  typeof detail === "string" && detail.toLowerCase().includes("your account has been banned");

class ApiError extends Error {
  constructor(message, response, options) {
    super(message, options);
    this.name = "ApiError";
    this.response = response;
  }
}

const readBody = async (response, responseType) => {
  if (responseType === "blob") return response.blob();
  const text = await response.text();
  if (!text) return "";
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

// Joins like axios's baseURL, so a base with a path (the desktop hosted proxy) keeps it.
const resolveUrl = (baseUrl, url) => {
  if (/^https?:\/\//i.test(url)) return new URL(url);
  const base = baseUrl || window.location.origin;
  return new URL(`${base.replace(/\/+$/, "")}/${String(url).replace(/^\/+/, "")}`, window.location.origin);
};

// A fetch client with the part of axios's interface the app uses: resolves to
// { data, status, headers }, and rejects non-2xx responses with
// error.response = { status, data }. Config: params, headers, timeout and
// responseType ("blob"). Hosted requests carry the session token and report bans;
// requests to the local desktop service do neither.
const createClient = (baseUrl, { hosted }) => {
  const request = async (method, url, data, config = {}) => {
    const target = resolveUrl(baseUrl, url);
    for (const [name, value] of Object.entries(config.params || {})) {
      if (value != null) target.searchParams.set(name, value);
    }
    const headers = { ...config.headers };
    const token = hosted ? getToken() : null;
    if (token) headers.Authorization = `Bearer ${token}`;
    let body;
    if (data instanceof FormData) {
      // The browser sets the multipart boundary itself.
      delete headers["Content-Type"];
      body = data;
    } else if (data != null) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(data);
    }

    const controller = config.timeout ? new AbortController() : null;
    const timer = controller && setTimeout(() => controller.abort(), config.timeout);
    let response;
    try {
      response = await fetch(target, { method, headers, body, signal: controller?.signal });
    } catch (cause) {
      const message = controller?.signal.aborted ? `timeout of ${config.timeout}ms exceeded` : "Network Error";
      throw new ApiError(message, undefined, { cause });
    } finally {
      clearTimeout(timer);
    }

    const payload = await readBody(response, config.responseType);
    if (!response.ok) {
      if (hosted && isBannedDetail(payload?.detail)) {
        window.dispatchEvent(new CustomEvent("pycollab:account-banned", { detail: payload.detail }));
      }
      throw new ApiError(`Request failed with status code ${response.status}`, { status: response.status, data: payload });
    }
    return { data: payload, status: response.status, headers: response.headers };
  };

  return {
    get: (url, config) => request("GET", url, undefined, config),
    delete: (url, config) => request("DELETE", url, undefined, config),
    post: (url, data, config) => request("POST", url, data, config),
    put: (url, data, config) => request("PUT", url, data, config),
    patch: (url, data, config) => request("PATCH", url, data, config),
  };
};

const localApi = createClient(LOCAL_API_BASE, { hosted: false });
const hostedApi = createClient(DESKTOP_HOSTED_PROXY_BASE, { hosted: true });

export { API_BASE, HOSTED_API_BASE, HOSTED_WEB_BASE, LOCAL_API_BASE, hostedApi, localApi };
export default hostedApi;
