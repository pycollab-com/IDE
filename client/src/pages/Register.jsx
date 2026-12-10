import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import api from "../api";
import { clearAttribution, markRegisterView, signupAttribution } from "../analytics";
import { FiUser, FiArrowRight } from "react-icons/fi";
import GoogleLogin from "../components/GoogleLogin";
import { GOOGLE_CLIENT_ID, IS_DESKTOP_APP } from "../googleConfig";
import {
  clearGoogleSignupPayload,
  getGoogleSignupPayload,
  setGoogleSignupPayload,
  startGoogleAuth,
} from "../utils/googleAuth";
import { startDesktopHostedAuth } from "../utils/desktopHostedAuth";
import { extractErrorDetail } from "../utils/apiErrors";
import { USERNAME_HINT, usernameProblem } from "../utils/username";
import usePageTitle from "../ui/usePageTitle";
import AuthLayout, { AuthError, GoogleGlyph } from "./auth/AuthLayout";
import PasswordInput from "../components/PasswordInput";

export default function RegisterPage({ onAuth }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [googleSignup, setGoogleSignup] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const googleButtonRef = useRef(null);
  const [googleButtonWidth, setGoogleButtonWidth] = useState(0);
  const googleEnabled = Boolean(GOOGLE_CLIENT_ID);
  const isGoogleCompletion = Boolean(googleSignup?.signup_token);
  const usernameError = usernameProblem(username);
  usePageTitle("Sign up");
  // Keep ?redirect=… when switching to login, so the visitor still lands where they were going.
  const { search } = useLocation();
  const loginPath = `/login${search}`;

  useEffect(markRegisterView, []);

  useEffect(() => {
    const payload = getGoogleSignupPayload();
    if (!payload?.signup_token) return;
    setGoogleSignup(payload);
    if (payload.suggested_username) setUsername(payload.suggested_username);
    if (payload.suggested_display_name) setDisplayName(payload.suggested_display_name);
  }, []);

  useEffect(() => {
    if (!googleEnabled || IS_DESKTOP_APP || !googleButtonRef.current) return;
    const host = googleButtonRef.current;
    const updateWidth = () => {
      const width = Math.floor(host.getBoundingClientRect().width);
      setGoogleButtonWidth(width > 0 ? width : 0);
    };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(host);
    return () => observer.disconnect();
  }, [googleEnabled]);

  const submit = async (e) => {
    e.preventDefault();
    setError("");

    if (usernameError) return;

    setLoading(true);
    try {
      if (isGoogleCompletion) {
        const res = await api.post("/auth/google/complete-signup", {
          signup_token: googleSignup.signup_token,
          username,
          display_name: displayName || username,
          attribution: signupAttribution(),
        });
        clearAttribution();
        clearGoogleSignupPayload();
        setGoogleSignup(null);
        localStorage.setItem("pycollab:onboardingPending", "1");
        onAuth(res.data);
        return;
      }

      const res = await api.post("/auth/register", {
        username,
        password,
        display_name: displayName || username,
        attribution: signupAttribution(),
      });
      clearAttribution();
      localStorage.setItem("pycollab:onboardingPending", "1");
      onAuth(res.data);
    } catch (err) {
      const detail = extractErrorDetail(err, "Couldn't create your account.");
      setError(detail);
      if (isGoogleCompletion && /signup token/i.test(detail)) {
        clearGoogleSignupPayload();
        setGoogleSignup(null);
      }
      setLoading(false);
    }
  };

  const handleGoogleSuccess = async (response) => {
    setError("");
    const idToken = response?.credential;
    if (!idToken) {
      setError("Google didn't complete the sign-up. Try again.");
      return;
    }
    setGoogleLoading(true);
    try {
      const result = await startGoogleAuth(idToken);
      if (result.status === "authenticated") {
        onAuth(result);
        return;
      }
      if (result.status === "needs_profile") {
        setGoogleSignupPayload(result);
        setGoogleSignup(result);
        setUsername(result.suggested_username || "");
        setDisplayName(result.suggested_display_name || "");
        return;
      }
      setError("Google didn't complete the sign-up. Try again.");
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't sign up with Google."));
    } finally {
      setGoogleLoading(false);
    }
  };

  // Google sign-up runs in the system browser and hands the session back to the app.
  const handleDesktopGoogleRegister = async () => {
    setError("");
    setGoogleLoading(true);
    try {
      const payload = await startDesktopHostedAuth("register");
      await onAuth(payload);
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't sign up with Google."));
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <AuthLayout
      tagline="Start a shared Python project in a minute."
      title={isGoogleCompletion ? "Choose your username" : "Sign up"}
      subtitle={
        isGoogleCompletion
          ? "One more step to finish signing up with Google."
          : "It's free. You can invite people as soon as you're in."
      }
    >
        <>
          <form onSubmit={submit} className="ap-form">
            <div className="ap-field">
              <label className="field-label" htmlFor="r-user">
                Username <span className="ap-required" aria-hidden="true">*</span>
              </label>
              <div className="input-wrap">
                <FiUser className="input-icon" />
                <input
                  id="r-user"
                  className="input"
                  placeholder="yourname"
                  autoComplete="username"
                  autoCapitalize="off"
                  maxLength={32}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  aria-invalid={Boolean(usernameError)}
                  aria-describedby="r-user-hint"
                  required
                />
              </div>
              <p id="r-user-hint" className={usernameError ? "field-error" : "ap-hint"}>{usernameError || USERNAME_HINT}</p>
            </div>

            <div className="ap-field">
              <label className="field-label" htmlFor="r-display">Display name</label>
              <div className="input-wrap">
                <FiUser className="input-icon" />
                <input
                  id="r-display"
                  className="input"
                  placeholder="Your name"
                  autoComplete="name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </div>
              <p className="ap-hint">Optional. Shown to people you work with.</p>
            </div>

            {!isGoogleCompletion && (
              <div className="ap-field">
                <label className="field-label" htmlFor="r-pass">
                  Password <span className="ap-required" aria-hidden="true">*</span>
                </label>
                <PasswordInput
                  id="r-pass"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  minLength={8}
                />
              </div>
            )}

            <AuthError error={error} />

            <button className="btn btn-lg btn-block" type="submit" disabled={loading || Boolean(usernameError)}>
              {loading ? "Creating account…" : <>{isGoogleCompletion ? "Finish signing up" : "Create account"} <FiArrowRight size={16} /></>}
            </button>
          </form>

          {!isGoogleCompletion && googleEnabled && (
            <>
              <div className="ap-sep"><span>or</span></div>
              {IS_DESKTOP_APP ? (
                <button className="btn-secondary btn-lg ap-social" onClick={handleDesktopGoogleRegister} disabled={googleLoading} type="button">
                  {googleLoading ? "Waiting for your browser…" : <><GoogleGlyph /> Sign up with Google</>}
                </button>
              ) : (
                <div className={`ap-google-wrap${googleLoading ? " is-busy" : ""}`}>
                  <button className="btn-secondary btn-lg ap-social google-auth-visual" disabled={googleLoading} type="button" tabIndex={-1} aria-hidden="true">
                    {googleLoading ? "Connecting…" : <><GoogleGlyph /> Sign up with Google</>}
                  </button>
                  <div className="google-auth-overlay">
                    <div ref={googleButtonRef}>
                      <GoogleLogin
                        onSuccess={handleGoogleSuccess}
                        onError={() => setError("Couldn't sign up with Google.")}
                        text="signup_with"
                        width={googleButtonWidth > 0 ? googleButtonWidth : undefined}
                      />
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          <p className="ap-switch">
            Already have an account?{" "}
            <Link to={loginPath} className="ap-link">
              Log in <FiArrowRight size={13} />
            </Link>
          </p>
          <p className="ap-switch">
            <Link to="/privacy" className="ap-link">What we collect</Link>
          </p>
        </>
    </AuthLayout>
  );
}
