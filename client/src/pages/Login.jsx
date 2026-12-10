import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import api, { localApi } from "../api";
import { FiUser, FiArrowRight, FiShield } from "react-icons/fi";
import { startAuthentication } from "@simplewebauthn/browser";
import GoogleLogin from "../components/GoogleLogin";
import { GOOGLE_CLIENT_ID, IS_DESKTOP_APP } from "../googleConfig";
import { setGoogleSignupPayload, startGoogleAuth } from "../utils/googleAuth";
import { startDesktopHostedAuth } from "../utils/desktopHostedAuth";
import { extractErrorDetail } from "../utils/apiErrors";
import usePageTitle from "../ui/usePageTitle";
import AuthLayout, { AuthError, GoogleGlyph } from "./auth/AuthLayout";
import PasswordInput from "../components/PasswordInput";

export default function LoginPage({ onAuth }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [passkeyLoading, setPasskeyLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const googleButtonRef = useRef(null);
  const [googleButtonWidth, setGoogleButtonWidth] = useState(0);
  const navigate = useNavigate();
  // The app routes with the hash, so ?redirect=… lives in the router location, not window.location.
  const { search } = useLocation();
  const googleEnabled = Boolean(GOOGLE_CLIENT_ID);
  usePageTitle("Log in");
  // Keep ?redirect=… when switching to sign-up, so the visitor still lands where they were going.
  const registerPath = `/register${search}`;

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
    setLoading(true);
    try {
      // The desktop service signs in against the hosted API and keeps the session on this device.
      let res;
      if (IS_DESKTOP_APP) {
        res = await localApi.post("/ide/auth/login", { username, password });
      } else {
        const form = new FormData();
        form.append("username", username);
        form.append("password", password);
        res = await api.post("/auth/login", form);
      }
      onAuth(res.data);
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't log in. Check your username and password."));
      setLoading(false);
    }
  };

  const handlePasskeyLogin = async () => {
    setError("");
    setPasskeyLoading(true);
    try {
      if (IS_DESKTOP_APP) {
        // Passkeys belong to pycollab.com, so the system browser completes them for the app.
        await onAuth(await startDesktopHostedAuth("login", { method: "passkey" }));
        return;
      }
      const optionsRes = await api.post("/auth/passkey/login/options");
      const assertion = await startAuthentication({ optionsJSON: optionsRes.data });
      const verifyRes = await api.post("/auth/passkey/login/complete", assertion);
      onAuth(verifyRes.data);
    } catch (err) {
      if (err.name === "NotAllowedError") {
        setError("Passkey login was cancelled.");
      } else {
        setError(extractErrorDetail(err, "Couldn't log in with a passkey."));
      }
      setPasskeyLoading(false);
    }
  };

  const handleGoogleSuccess = async (response) => {
    setError("");
    const idToken = response?.credential;
    if (!idToken) {
      setError("Google didn't complete the login. Try again.");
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
        navigate(`/register${search}`);
        return;
      }
      setError("Google didn't complete the login. Try again.");
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't log in with Google."));
    } finally {
      setGoogleLoading(false);
    }
  };

  // Google sign-in runs in the system browser and hands the session back to the app.
  const handleDesktopGoogleLogin = async () => {
    setError("");
    setGoogleLoading(true);
    try {
      const payload = await startDesktopHostedAuth("login");
      await onAuth(payload);
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't log in with Google."));
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <AuthLayout
      tagline="Code Python together, in your browser."
      title="Log in"
      subtitle="Welcome back."
    >
        <>
          <form onSubmit={submit} className="ap-form">
            <div className="ap-field">
              <label className="field-label" htmlFor="l-user">Username</label>
              <div className="input-wrap">
                <FiUser className="input-icon" />
                <input
                  id="l-user"
                  className="input"
                  autoComplete="username"
                  autoCapitalize="off"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="ap-field">
              <label className="field-label" htmlFor="l-pass">Password</label>
              <PasswordInput id="l-pass" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
            </div>

            <details className="ap-forgot">
              <summary>Forgot your password?</summary>
              <p>
                If you've linked Google or added a passkey, log in with that below. Otherwise, email{" "}
                <a className="ap-link" href="mailto:support@pycollab.com">support@pycollab.com</a> with your username and
                we'll help you get back in.
              </p>
            </details>

            <AuthError error={error} />

            <button className="btn btn-lg btn-block" type="submit" disabled={loading}>
              {loading ? "Logging in…" : <>Log in <FiArrowRight size={16} /></>}
            </button>
          </form>

          {googleEnabled && (
            <>
              <div className="ap-sep"><span>or</span></div>
              {IS_DESKTOP_APP ? (
                <button className="btn-secondary btn-lg ap-social" onClick={handleDesktopGoogleLogin} disabled={googleLoading} type="button">
                  {googleLoading ? "Waiting for your browser…" : <><GoogleGlyph /> Log in with Google</>}
                </button>
              ) : (
                <div className={`ap-google-wrap${googleLoading ? " is-busy" : ""}`}>
                  <button className="btn-secondary btn-lg ap-social google-auth-visual" disabled={googleLoading} type="button" tabIndex={-1} aria-hidden="true">
                    {googleLoading ? "Connecting…" : <><GoogleGlyph /> Log in with Google</>}
                  </button>
                  <div className="google-auth-overlay">
                    <div ref={googleButtonRef}>
                      <GoogleLogin
                        onSuccess={handleGoogleSuccess}
                        onError={() => setError("Couldn't log in with Google.")}
                        text="signin_with"
                        width={googleButtonWidth > 0 ? googleButtonWidth : undefined}
                      />
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          {!googleEnabled && <div className="ap-sep"><span>or</span></div>}
          <button className="btn-secondary btn-lg ap-social" onClick={handlePasskeyLogin} disabled={passkeyLoading} type="button">
            {passkeyLoading
              ? IS_DESKTOP_APP ? "Finish in your browser…" : "Waiting for your passkey…"
              : <><FiShield size={15} /> Log in with a passkey</>}
          </button>

          <p className="ap-switch">
            New to PyCollab?{" "}
            <Link to={registerPath} className="ap-link">
              Sign up free <FiArrowRight size={13} />
            </Link>
          </p>
        </>
    </AuthLayout>
  );
}
