import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate, useNavigationType, useParams } from "react-router-dom";
import api, { isBannedDetail } from "./api";
import { getToken, hasToken, setToken } from "./auth";
import { clearPersistentSession, initializePersistentState } from "./persistentState";
import { loadStoredUser, storeUser } from "./session";
import useServiceStatus from "./hooks/useServiceStatus";
import OfflineBanner from "./components/OfflineBanner";
import { isProjectPublicId } from "./projects/projectPaths";
import { DialogHost } from "./ui/dialogs";
import { Toaster } from "./ui/toasts";
import { getDesktopContext } from "./utils/desktopBridge";

// Each page is its own chunk, so a visit downloads only the page it opens.
const Dashboard = lazy(() => import("./pages/Dashboard"));
const HostedEditorPage = lazy(() => import("./pages/HostedEditor"));
const LocalEditorPage = lazy(() => import("./pages/LocalEditor"));
const CachedProjectPage = lazy(() => import("./pages/CachedProject"));
const LoginPage = lazy(() => import("./pages/Login"));
const RegisterPage = lazy(() => import("./pages/Register"));
const Onboarding = lazy(() => import("./pages/Onboarding"));
const AdminPage = lazy(() => import("./pages/admin/AdminPage"));
const SettingsPage = lazy(() => import("./pages/Settings"));
const ProfilePage = lazy(() => import("./pages/Profile"));
const ExplorePage = lazy(() => import("./pages/Explore"));
const MessagesPage = lazy(() => import("./pages/Messages"));
const NotFound = lazy(() => import("./pages/NotFound"));
const Privacy = lazy(() => import("./pages/Privacy"));
const BannedPage = lazy(() => import("./pages/Banned"));
const ShareJoin = lazy(() => import("./pages/ShareJoin"));
const Layout = lazy(() => import("./components/Layout"));

const SESSION_CHECK_TIMEOUT_MS = 8000;

const SessionLoading = () => (
  <main className="session-loading" aria-live="polite" aria-busy="true">
    <div className="spinner" aria-hidden="true" />
    <p>Checking your login…</p>
  </main>
);

const PageLoading = () => (
  <main className="session-loading" aria-busy="true">
    <div className="spinner" aria-hidden="true" />
  </main>
);

// Deep links survive the trip through login so a shared project URL isn't lost.
const loginPathFor = (location) => {
  const target = `${location.pathname}${location.search}`;
  return target === "/" ? "/login" : `/login?redirect=${encodeURIComponent(target)}`;
};

const ProtectedRoute = ({ authenticated, user, onLogout, requirePublicProjectId = false, children }) => {
  const location = useLocation();
  const { id } = useParams();
  // Only real project URLs (public ids) exist; /projects/123 is a 404 like any other bad path.
  if (requirePublicProjectId && !isProjectPublicId(id)) return <NotFound />;
  if (!authenticated) return <Navigate to={loginPathFor(location)} replace />;
  if (user?.is_banned) return <BannedPage user={user} onLogout={onLogout} />;
  return children;
};

// /admin looks like any other missing page to everyone but admins.
const AdminRoute = ({ authenticated, user, onLogout, children }) => {
  const [status, setStatus] = useState(authenticated ? "checking" : "hidden");

  useEffect(() => {
    let cancelled = false;
    if (!authenticated) {
      setStatus("hidden");
      return undefined;
    }
    api
      .get("/users/me", { timeout: SESSION_CHECK_TIMEOUT_MS })
      .then((res) => !cancelled && setStatus(res.data?.is_admin ? "authorized" : "hidden"))
      .catch(() => !cancelled && setStatus("hidden"));
    return () => {
      cancelled = true;
    };
  }, [authenticated]);

  if (status === "checking") return <SessionLoading />;
  if (status === "hidden") return <NotFound />;
  if (user?.is_banned) return <BannedPage user={user} onLogout={onLogout} />;
  return <Layout user={user} onLogout={onLogout}>{children}</Layout>;
};

const ProfileRoute = ({ user, onLogout }) => {
  if (user?.is_banned) {
    return <BannedPage user={user} onLogout={onLogout} />;
  }
  // The profile page picks its own frame: the app shell, the public header, or a bare 404.
  return <ProfilePage user={user} onLogout={onLogout} />;
};

export default function App() {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);
  const [storageLoaded, setStorageLoaded] = useState(false);
  const [authenticated, setAuthenticated] = useState(hasToken());
  const [desktopContext, setDesktopContext] = useState({
    isDesktop: false,
    platform: "web",
    version: "dev",
  });
  const serviceStatus = useServiceStatus();
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  const isAuthRoute = location.pathname === "/login" || location.pathname === "/register";
  const hasCompletedHostedCheck = Boolean(serviceStatus.checkedAt);
  const hostedOffline = hasCompletedHostedCheck && serviceStatus.hostedOnline === false;
  const authFetchPendingRef = useRef(false);

  // Client-side navigation keeps the previous page's scroll position. Start new
  // pages at the top; back/forward (POP) and #section links keep their own.
  useEffect(() => {
    if (navigationType === "POP" || location.hash) return;
    window.scrollTo(0, 0);
  }, [location.pathname]);

  const setBannedUser = () => {
    const currentUser = loadStoredUser() || user;
    if (!currentUser) return;
    setUser(storeUser({ ...currentUser, is_banned: true }));
  };

  const setUserPersisted = (nextUser, token) => {
    const nextToken = token ?? getToken();
    if (token) setToken(token);
    setUser(storeUser(nextUser));
    setAuthenticated(Boolean(nextToken));
  };

  const clearSessionState = () => {
    clearPersistentSession();
    setUser(null);
    setAuthenticated(false);
  };

  // Protected routes then send the user to login with ?redirect= for the page they were on.
  const invalidateSession = () => {
    clearSessionState();
  };

  const fetchMe = async ({ preserveSessionOnNetworkFailure = false } = {}) => {
    const requestedToken = getToken();

    try {
      const res = await api.get("/users/me", { timeout: SESSION_CHECK_TIMEOUT_MS });
      if (getToken() !== requestedToken) {
        return null;
      }
      setUserPersisted(res.data);
      return res.data;
    } catch (error) {
      if (getToken() !== requestedToken) {
        throw error;
      }
      if (isBannedDetail(error?.response?.data?.detail)) {
        setBannedUser();
        throw error;
      }
      const statusCode = error?.response?.status;
      if (statusCode === 401 || statusCode === 403) {
        invalidateSession();
        throw new Error("Failed to fetch current user");
      }

      if (preserveSessionOnNetworkFailure) {
        const cachedUser = loadStoredUser();
        if (cachedUser) {
          setUser(cachedUser);
          return cachedUser;
        }
      }

      throw error;
    }
  };

  useEffect(() => {
    let cancelled = false;

    initializePersistentState()
      .then((state) => {
        if (cancelled) return;
        setUser(state.user || null);
        setAuthenticated(Boolean(state.token));
      })
      .finally(() => {
        if (!cancelled) {
          setStorageLoaded(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    getDesktopContext().then(setDesktopContext).catch(() => {});
  }, []);

  useEffect(() => {
    document.documentElement.dataset.desktop = desktopContext.isDesktop ? "true" : "false";
    document.documentElement.dataset.desktopPlatform = desktopContext.platform || "web";
  }, [desktopContext]);

  useEffect(() => {
    if (!storageLoaded) {
      return;
    }

    setUser(loadStoredUser());
    if (!authenticated) {
      setReady(true);
      return;
    }

    if (authFetchPendingRef.current) {
      authFetchPendingRef.current = false;
      setReady(true);
      return;
    }

    if (!hasCompletedHostedCheck) {
      return;
    }

    if (!serviceStatus.hostedOnline) {
      setReady(true);
      return;
    }

    fetchMe({ preserveSessionOnNetworkFailure: true })
        .catch(() => {})
        .finally(() => setReady(true));
  }, [authenticated, hasCompletedHostedCheck, serviceStatus.hostedOnline, storageLoaded]);

  useEffect(() => {
    if (!user?.id || user.is_banned || !serviceStatus.hostedOnline) return undefined;
    // Loaded on demand so signed-out pages don't download the socket client.
    const messaging = import("./messaging/messagingSocket");
    messaging.then(({ connectMessagingSocket }) => connectMessagingSocket());
    return () => {
      messaging.then(({ disconnectMessagingSocket }) => disconnectMessagingSocket());
    };
  }, [user?.id, user?.is_banned, serviceStatus.hostedOnline]);

  useEffect(() => {
    if (!hostedOffline || !authenticated) {
      return;
    }

    const path = location.pathname;
    const allowedOffline =
      path === "/" ||
      path === "/projects-view" ||
      path.startsWith("/projects/") ||
      path.startsWith("/cached/projects/") ||
      path.startsWith("/local/projects/");

    if (!allowedOffline) {
      navigate("/", { replace: true });
    }
  }, [authenticated, hostedOffline, location.pathname, navigate]);

  useEffect(() => {
    const handleBanned = () => {
      setBannedUser();
      navigate("/", { replace: true });
    };
    window.addEventListener("pycollab:account-banned", handleBanned);
    window.addEventListener("pycollab:session-expired", invalidateSession);
    return () => {
      window.removeEventListener("pycollab:account-banned", handleBanned);
      window.removeEventListener("pycollab:session-expired", invalidateSession);
    };
  }, [navigate, user]);

  const handleAuth = async (payload) => {
    // handleAuth fetches the new session itself; the boot effect re-runs on the sign-in and would repeat it.
    authFetchPendingRef.current = !authenticated;
    setUserPersisted(payload.user, payload.access_token);
    try {
      await fetchMe({ preserveSessionOnNetworkFailure: true });
    } catch {
      navigate("/");
      return;
    }
    const params = new URLSearchParams(location.search);
    const redirect = params.get("redirect");
    const safeRedirect = redirect && redirect.startsWith("/") && !redirect.startsWith("//") ? redirect : "/";
    // Fresh signups get the immersive onboarding once (flag set by Register).
    if (!redirect && localStorage.getItem("pycollab:onboardingPending") === "1") {
      localStorage.removeItem("pycollab:onboardingPending");
      navigate("/onboarding");
      return;
    }
    navigate(safeRedirect);
  };

  const logout = () => {
    clearSessionState();
    navigate("/login");
  };

  if (!ready) return <SessionLoading />;

  return (
    <>
      <div className="animated-bg" />
      {isAuthRoute ? null : (
        <OfflineBanner hostedOnline={serviceStatus.hostedOnline} localOnline={serviceStatus.localOnline} />
      )}
      <Suspense fallback={<PageLoading />}>
      <Routes>
          <Route path="/welcome" element={<Navigate to={authenticated ? "/" : "/login"} replace />} />
          <Route
            path="/login"
            element={user?.is_banned ? <BannedPage user={user} onLogout={logout} /> : <LoginPage onAuth={handleAuth} />}
          />
          <Route
            path="/register"
            element={user?.is_banned ? <BannedPage user={user} onLogout={logout} /> : <RegisterPage onAuth={handleAuth} />}
          />
          <Route
            path="/onboarding"
            element={
              <ProtectedRoute authenticated={authenticated} user={user} onLogout={logout}>
                <Onboarding user={user} />
              </ProtectedRoute>
            }
          />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/local" element={<Navigate to="/" replace />} />
          <Route
            path="/local/projects/:id"
            element={<LocalEditorPage desktopContext={desktopContext} />}
          />
          <Route
            path="/cached/projects/:id"
            element={
              <ProtectedRoute authenticated={authenticated} user={user} onLogout={logout}>
                <CachedProjectPage user={user} hostedOnline={Boolean(serviceStatus.hostedOnline)} />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin"
            element={(
              <AdminRoute authenticated={authenticated} user={user} onLogout={logout}>
                <AdminPage user={user} />
              </AdminRoute>
            )}
          />
          <Route
            path="/users/:userId"
            element={<ProfileRoute user={user} onLogout={logout} />}
          />

          {/* Main Layout Routes */}
          <Route
            element={
              <ProtectedRoute authenticated={authenticated} user={user} onLogout={logout}>
                <Layout user={user} onLogout={logout} navigationLocked={hostedOffline} />
              </ProtectedRoute>
            }
          >
            <Route
              path="/"
              element={<Dashboard user={user} hostedOnline={Boolean(serviceStatus.hostedOnline)} desktopContext={desktopContext} />}
            />
            <Route
              path="/projects-view"
              element={<Dashboard user={user} hostedOnline={Boolean(serviceStatus.hostedOnline)} desktopContext={desktopContext} />}
            />
            <Route
              path="/settings"
              element={<SettingsPage user={user} onLogout={logout} onUserUpdate={setUserPersisted} />}
            />
            <Route path="/messages" element={<MessagesPage user={user} />} />
            <Route path="/messages/:conversationId" element={<MessagesPage user={user} />} />
            <Route path="/explore" element={<ExplorePage />} />
          </Route>

          {/* The editor is full-screen, outside the main layout. */}
          <Route
            path="/projects/:id"
            element={
              <ProtectedRoute authenticated={authenticated} user={user} onLogout={logout} requirePublicProjectId>
                {serviceStatus.hostedOnline ? (
                  <HostedEditorPage user={user} onLogout={logout} />
                ) : (
                  <CachedProjectPage user={user} hostedOnline={false} />
                )}
              </ProtectedRoute>
            }
          />

          <Route path="/share/:code" element={<ShareJoin user={user} />} />
          <Route path="*" element={<NotFound />} />
      </Routes>
      </Suspense>
      {/* After the routes so dialogs and toasts stack above page modals. */}
      <DialogHost />
      <Toaster />
    </>
  );
}
