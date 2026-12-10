import { useEffect, useMemo, useState } from "react";
import { FiAlertCircle, FiArrowRight, FiLoader } from "react-icons/fi";
import api from "../api";
import { GOOGLE_CLIENT_ID } from "../googleConfig";
import {
  clearDesktopGoogleFlow,
  completeDesktopAuth,
  getDesktopGoogleFlow,
  startDesktopGoogleRedirect,
} from "../utils/desktopAuthBridge";
import "./desktopGoogleAuth.css";
import { extractErrorDetail } from "../utils/apiErrors";
import usePageTitle from "../ui/usePageTitle";

function decodeJwtPayload(token) {
  const [, payload] = String(token || "").split(".");
  if (!payload) {
    throw new Error("Google did not return a valid ID token.");
  }

  const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  return JSON.parse(window.atob(padded));
}

function normalizeMode(mode) {
  return mode === "register" ? "register" : "login";
}

export default function DesktopGoogleAuthPage() {
  usePageTitle("Log in with Google");
  const [error, setError] = useState("");
  const [processing, setProcessing] = useState(false);
  const [completingSignup, setCompletingSignup] = useState(false);
  const [signupState, setSignupState] = useState(null);
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [completed, setCompleted] = useState(false);

  const searchParams = useMemo(() => new URLSearchParams(window.location.search), []);
  const hashParams = useMemo(
    () => new URLSearchParams(window.location.hash.startsWith("#") ? window.location.hash.slice(1) : window.location.hash),
    []
  );
  const flow = useMemo(() => getDesktopGoogleFlow(), []);
  const mode = normalizeMode(searchParams.get("mode") || flow?.mode);

  const finishDesktopAuth = async (payload) => {
    if (!flow?.callbackUrl || !flow?.state) {
      throw new Error("Desktop callback is missing.");
    }

    await completeDesktopAuth(
      { callbackUrl: flow.callbackUrl, state: flow.state },
      { status: "authenticated", payload }
    );
    clearDesktopGoogleFlow();
    setCompleted(true);
    window.setTimeout(() => {
      window.close();
    }, 600);
  };

  useEffect(() => {
    const returnedToken = hashParams.get("id_token");
    const returnedError = hashParams.get("error");
    if (returnedToken || returnedError) {
      return;
    }

    const callbackUrl = searchParams.get("desktopCallback");
    const state = searchParams.get("desktopState");
    if (!callbackUrl || !state) {
      return;
    }

    try {
      startDesktopGoogleRedirect(mode, { callbackUrl, state });
    } catch (err) {
      setError(err.message || "Couldn't open Google. Try again.");
    }
  }, [hashParams, mode, searchParams]);

  useEffect(() => {
    const returnedToken = hashParams.get("id_token");
    const returnedState = hashParams.get("state");
    const returnedError = hashParams.get("error");
    const callbackUrl = searchParams.get("desktopCallback");
    const desktopState = searchParams.get("desktopState");

    if (!flow) {
      if (!returnedToken && !returnedError && callbackUrl && desktopState) {
        return;
      }
      setError("This login link has expired. Go back to the PyCollab app and try again.");
      return;
    }

    if (returnedError) {
      setError(hashParams.get("error_description") || "Google login was cancelled.");
      clearDesktopGoogleFlow();
      return;
    }

    if (!returnedToken) {
      setError("Google didn't finish the login. Go back to the PyCollab app and try again.");
      clearDesktopGoogleFlow();
      return;
    }

    if (returnedState !== flow.oauthState) {
      setError("This login link doesn't match your app. Go back to the PyCollab app and try again.");
      clearDesktopGoogleFlow();
      return;
    }

    let tokenPayload;
    try {
      tokenPayload = decodeJwtPayload(returnedToken);
    } catch (err) {
      setError(err.message || "Google didn't finish the login. Try again.");
      clearDesktopGoogleFlow();
      return;
    }

    if (tokenPayload.nonce !== flow.nonce) {
      setError("This login link doesn't match your app. Go back to the PyCollab app and try again.");
      clearDesktopGoogleFlow();
      return;
    }

    const audience = tokenPayload.aud;
    const hasExpectedAudience = Array.isArray(audience)
      ? audience.includes(GOOGLE_CLIENT_ID)
      : audience === GOOGLE_CLIENT_ID;

    if (!hasExpectedAudience) {
      setError("Google login failed. Go back to the PyCollab app and try again.");
      clearDesktopGoogleFlow();
      return;
    }

    setProcessing(true);
    api
      .post("/auth/google/start", { id_token: returnedToken })
      .then(async (result) => {
        const response = result.data;
        if (response?.status === "authenticated") {
          await finishDesktopAuth(response);
          return;
        }

        if (response?.status === "needs_profile") {
          setSignupState(response);
          setUsername(response.suggested_username || "");
          setDisplayName(response.suggested_display_name || "");
          window.history.replaceState({}, document.title, window.location.pathname);
          return;
        }

        throw new Error("Unexpected Google auth response.");
      })
      .catch((err) => {
        setError(extractErrorDetail(err, "Couldn't log in with Google."));
        clearDesktopGoogleFlow();
      })
      .finally(() => {
        setProcessing(false);
      });
  }, [flow, hashParams, searchParams]);

  const completeSignup = async (event) => {
    event.preventDefault();
    if (!signupState?.signup_token) {
      setError("Google sign-up could not be resumed. Go back to the PyCollab app and try again.");
      return;
    }

    setError("");
    setCompletingSignup(true);
    try {
      const res = await api.post("/auth/google/complete-signup", {
        signup_token: signupState.signup_token,
        username,
        display_name: displayName || username,
      });
      await finishDesktopAuth(res.data);
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't sign up with Google."));
    } finally {
      setCompletingSignup(false);
    }
  };

  return (
    <main className="desktop-google-auth-page">
      <section className="desktop-google-auth-card">
        <div className="desktop-google-auth-kicker">PyCollab for Mac</div>
        <h1>
          {completed
            ? "You're logged in"
            : signupState
              ? "Finish your account"
              : mode === "register"
                ? "Sign up with Google"
                : "Log in with Google"}
        </h1>
        <p>
          {completed
            ? "Return to the desktop app to continue."
            : signupState
              ? "Choose a username to finish signing up."
              : "Opening Google. You'll be sent back to the desktop app when you're done."}
        </p>

        {processing ? (
          <div className="desktop-google-auth-status">
            <FiLoader size={16} className="desktop-google-auth-spinner" />
            <span>Verifying your Google account…</span>
          </div>
        ) : null}

        {error ? (
          <div className="desktop-google-auth-error">
            <FiAlertCircle size={16} />
            <span>{error}</span>
          </div>
        ) : null}

        {!completed && signupState ? (
          <form className="desktop-google-auth-form" onSubmit={completeSignup}>
            <label>
              <span>Display name</span>
              <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="Your name" />
            </label>
            <label>
              <span>Username</span>
              <input value={username} onChange={(event) => setUsername(event.target.value)} placeholder="yourname" required />
            </label>
            <button type="submit" disabled={completingSignup}>
              {completingSignup ? "Finishing…" : <>Finish sign-up <FiArrowRight size={14} /></>}
            </button>
          </form>
        ) : null}
      </section>

    </main>
  );
}
