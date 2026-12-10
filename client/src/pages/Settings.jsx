import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { FiKey, FiLock, FiLogOut, FiPlus, FiShield, FiTrash2, FiUpload, FiUser } from "react-icons/fi";
import { startRegistration } from "@simplewebauthn/browser";
import GoogleLogin from "../components/GoogleLogin";
import api, { HOSTED_WEB_BASE } from "../api";
import { GOOGLE_CLIENT_ID, IS_DESKTOP_APP } from "../googleConfig";
import { setToken } from "../auth";
import { openExternalUrl } from "../utils/desktopBridge";
import { loadStoredUser, storeUser } from "../session";
import { verifyEmailWithGoogle } from "../utils/googleAuth";
import { extractErrorDetail } from "../utils/apiErrors";
import { avatarUrl } from "../utils/profileLinks";
import { parseServerTime } from "../utils/relativeTime";
import { USERNAME_HINT, usernameProblem } from "../utils/username";
import { MAX_PROFILE_LINKS, isValidProfileLink, normalizeProfileLinks } from "../utils/socialLinks";
import { confirmDialog, promptDialog } from "../ui/dialogs";
import { showError, showSuccess } from "../ui/toasts";
import usePageTitle from "../ui/usePageTitle";
import ChangePasswordModal from "./settings/ChangePasswordModal";

const SECTIONS = [
  { id: "profile", label: "Profile", icon: <FiUser /> },
  { id: "account", label: "Account", icon: <FiShield /> },
  { id: "security", label: "Security", icon: <FiLock /> },
];

const BIO_MAX_LENGTH = 300;

const profileFieldsOf = (user) => ({
  display_name: user?.display_name || "",
  description: user?.description || "",
  links: Array.isArray(user?.links) ? user.links : [],
});

const sameProfile = (a, b) =>
  a.display_name === b.display_name &&
  a.description.trim() === b.description.trim() &&
  normalizeProfileLinks(a.links).join("|") === normalizeProfileLinks(b.links).join("|");

// One setting: what it is on the left, its action on the right.
function SettingRow({ title, description, children, danger = false }) {
  return (
    <div className={`settings-row${danger ? " danger" : ""}`}>
      <div className="settings-row-text">
        <div className="settings-row-title">{title}</div>
        {description && <div className="settings-row-description">{description}</div>}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  );
}

export default function Settings({ user: currentUser, onLogout, onUserUpdate }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const section = SECTIONS.some((s) => s.id === searchParams.get("section")) ? searchParams.get("section") : "profile";
  const [baselineUser, setBaselineUser] = useState(currentUser || null);
  const [profile, setProfile] = useState(profileFieldsOf(currentUser));
  const [saving, setSaving] = useState("");
  const [passkeys, setPasskeys] = useState([]);
  const [passwordOpen, setPasswordOpen] = useState(false);
  // Google sign-in buttons need a real web origin, which the desktop app does not have.
  const googleEnabled = Boolean(GOOGLE_CLIENT_ID) && !IS_DESKTOP_APP;
  usePageTitle("Settings");

  useEffect(() => {
    if (!currentUser) return;
    const cachedUser = loadStoredUser();
    const sourceUser = cachedUser?.id === currentUser.id ? { ...currentUser, ...cachedUser } : currentUser;
    setBaselineUser(sourceUser);
    setProfile(profileFieldsOf(sourceUser));
  }, [currentUser]);

  useEffect(() => {
    if (currentUser) fetchPasskeys();
  }, [currentUser]);

  // Desktop passkeys are added on pycollab.com. On returning to the app, refresh this account's
  // list; a new entry there confirms the browser was signed in to the same account.
  const passkeyCountBeforeHandoff = useRef(null);
  useEffect(() => {
    if (!IS_DESKTOP_APP || !currentUser) return undefined;
    const refresh = async () => {
      const count = await fetchPasskeys();
      if (passkeyCountBeforeHandoff.current !== null && count > passkeyCountBeforeHandoff.current) {
        passkeyCountBeforeHandoff.current = null;
        showSuccess("Passkey added");
      }
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [currentUser]);

  // Persist locally and lift to the app shell so the sidebar updates immediately.
  const applyUserUpdate = (nextUser) => {
    const persistedUser = storeUser(nextUser);
    setBaselineUser(persistedUser);
    onUserUpdate?.(persistedUser);
    return persistedUser;
  };

  // Runs one save action, marking which control is busy and reporting the outcome as a toast.
  const run = async (key, action, fallbackError) => {
    setSaving(key);
    try {
      await action();
      return true;
    } catch (err) {
      showError(err?.name === "NotAllowedError" ? "That was cancelled." : extractErrorDetail(err, fallbackError));
      return false;
    } finally {
      setSaving("");
    }
  };

  const fetchPasskeys = async () => {
    try {
      const res = await api.get("/auth/passkey/credentials");
      setPasskeys(res.data);
      return Array.isArray(res.data) ? res.data.length : 0;
    } catch {
      // Passkeys are optional; the list just stays empty.
      return null;
    }
  };

  const baselineProfile = profileFieldsOf(baselineUser);
  const profileDirty = !sameProfile(profile, baselineProfile);

  const updateLink = (index, value) =>
    setProfile((prev) => ({ ...prev, links: prev.links.map((item, i) => (i === index ? value : item)) }));

  const saveProfile = (event) => {
    event.preventDefault();
    const invalidLink = profile.links.find((link) => link.trim() && !isValidProfileLink(link));
    if (invalidLink) {
      showError(`"${invalidLink}" isn't a valid link. Links start with https://`);
      return;
    }
    const submitted = profile;
    run("profile", async () => {
      const res = await api.patch("/users/me", {
        display_name: submitted.display_name,
        description: submitted.description.trim(),
        links: normalizeProfileLinks(submitted.links),
      });
      const saved = profileFieldsOf(applyUserUpdate(res.data));
      // Keep anything typed while the save was in flight; otherwise show what the server stored.
      setProfile((current) => (current === submitted ? saved : current));
      showSuccess("Profile saved");
    }, "Couldn't save your profile.");
  };

  const uploadPicture = (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    run("picture", async () => {
      const res = await api.put("/users/me/picture", form, { headers: { "Content-Type": "multipart/form-data" } });
      applyUserUpdate(res.data);
      showSuccess("Photo updated");
    }, "Couldn't upload that photo.");
  };

  const inviteLink = `${HOSTED_WEB_BASE}/welcome?ref=${baselineUser?.username || ""}`;
  const copyInviteLink = () => navigator.clipboard.writeText(inviteLink).then(
    () => showSuccess("Invite link copied"),
    () => showError("Couldn't copy the link."),
  );

  const changeUsername = async () => {
    const username = await promptDialog({
      title: "Change username",
      label: "New username",
      defaultValue: baselineUser?.username || "",
      confirmLabel: "Change username",
      hint: `${USERNAME_HINT} Your profile link changes too, and the old one stops working.`,
      maxLength: 32,
      validate: (value) => (value === baselineUser?.username ? "That's your current username." : usernameProblem(value)),
    });
    if (!username) return;
    run("username", async () => {
      applyUserUpdate((await api.patch("/users/me", { username })).data);
      showSuccess(`You're now @${username}`);
    }, "Couldn't change your username.");
  };

  const changePassword = async ({ current, next }) => {
    const saved = await run("password", async () => {
      const res = await api.post("/users/me/password", { current_password: current || null, new_password: next });
      // Every other session was logged out; keep this one on the fresh token.
      setToken(res.data.access_token);
      applyUserUpdate({ ...baselineUser, ...res.data.user, password_set: true });
      showSuccess("Password saved. Other devices have been logged out.");
    }, "Couldn't change your password.");
    if (saved) setPasswordOpen(false);
  };

  const logoutEverywhere = async () => {
    const confirmed = await confirmDialog({
      title: "Log out everywhere?",
      message: "You'll be logged out on every device, including this one.",
      confirmLabel: "Log out everywhere",
    });
    if (!confirmed) return;
    try {
      await api.post("/auth/logout-all");
    } finally {
      onLogout();
    }
  };

  const linkGoogle = (response) => {
    if (!response?.credential) {
      showError("Google didn't finish linking. Try again.");
      return;
    }
    run("email", async () => {
      applyUserUpdate(await verifyEmailWithGoogle(response.credential));
      showSuccess("Google account linked");
    }, "Couldn't link your Google account.");
  };

  const unlinkGoogle = async () => {
    const confirmed = await confirmDialog({
      title: "Unlink Google?",
      message: hasPassword
        ? "Your email is removed and you can no longer log in with Google. You can still log in with your password."
        : "Set a password first, or you won't be able to log in after unlinking.",
      confirmLabel: "Unlink Google",
      danger: true,
    });
    if (!confirmed) return;
    run("email", async () => {
      applyUserUpdate((await api.patch("/users/me", { email: "" })).data);
      showSuccess("Google unlinked");
    }, "Couldn't unlink Google.");
  };

  const addPasskey = () => {
    if (IS_DESKTOP_APP) {
      // WebAuthn can't register pycollab.com passkeys from the app's loopback origin.
      return confirmDialog({
        title: "Add a passkey in your browser",
        message: `Your browser will open PyCollab's security settings. Check it's signed in as @${currentUser?.username} before adding the passkey, so it's added to this account.`,
        confirmLabel: "Open browser",
      }).then((confirmed) => confirmed && run("passkey", async () => {
        passkeyCountBeforeHandoff.current = passkeys.length;
        await openExternalUrl(`${HOSTED_WEB_BASE}/settings?section=security`);
      }, "Couldn't open your browser."));
    }
    return run("passkey", async () => {
      const optionsRes = await api.post("/auth/passkey/register/options");
      const attestation = await startRegistration({ optionsJSON: optionsRes.data });
      await api.post("/auth/passkey/register/complete", attestation);
      await fetchPasskeys();
      showSuccess("Passkey added");
    }, "Couldn't add a passkey.");
  };

  const removePasskey = async (passkey) => {
    const confirmed = await confirmDialog({
      title: `Remove "${passkey.device_name}"?`,
      message: "You won't be able to log in with this passkey any more.",
      confirmLabel: "Remove passkey",
      danger: true,
    });
    if (!confirmed) return;
    run("passkey", async () => {
      await api.delete(`/auth/passkey/credentials/${passkey.id}`);
      await fetchPasskeys();
      showSuccess("Passkey removed");
    }, "Couldn't remove that passkey.");
  };

  const deleteAccount = async () => {
    const confirmed = await confirmDialog({
      title: "Delete your account?",
      message: "This permanently deletes your account and every project you own, for everyone who works on them. It can't be undone.",
      confirmLabel: "Delete my account",
      danger: true,
      requireText: baselineUser?.username || "delete",
    });
    if (!confirmed) return;
    run("delete", async () => {
      await api.delete("/users/me");
      onLogout();
    }, "Couldn't delete your account.");
  };

  const pictureUrl = avatarUrl(baselineUser?.profile_picture_path);
  const hasPassword = baselineUser?.password_set !== false;
  const goTo = (id) => setSearchParams(id === "profile" ? {} : { section: id }, { replace: true });

  return (
    <div className="container page-shell settings-page">
      <header className="settings-top">
        <h1 className="page-title">Settings</h1>
        <button type="button" className="btn-secondary" onClick={onLogout}>
          <FiLogOut size={16} /> Log out
        </button>
      </header>

      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          {SECTIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`settings-nav-item${section === item.id ? " active" : ""}`}
              aria-current={section === item.id ? "page" : undefined}
              onClick={() => goTo(item.id)}
            >
              {item.icon} {item.label}
            </button>
          ))}
        </nav>

        <div className="settings-main">
          {section === "profile" && (
            <form className="panel settings-card" onSubmit={saveProfile}>
              <h2 className="settings-card-title">Profile</h2>
              <p className="settings-card-description">What other people see on your profile and in projects.</p>

              <SettingRow title="Photo" description="Updates as soon as you pick one.">
                <div className="settings-photo">
                  <span className="settings-photo-frame">
                    {pictureUrl ? <img src={pictureUrl} alt="" /> : (profile.display_name || baselineUser?.username || "?")[0].toUpperCase()}
                  </span>
                  <label className="btn-secondary">
                    <FiUpload /> {saving === "picture" ? "Uploading…" : "Change"}
                    <input type="file" hidden accept="image/*" onChange={uploadPicture} disabled={saving === "picture"} />
                  </label>
                </div>
              </SettingRow>

              <label className="field">
                <span className="field-label">Display name</span>
                <input
                  className="input"
                  value={profile.display_name}
                  onChange={(e) => setProfile({ ...profile, display_name: e.target.value })}
                  placeholder="Your name"
                  autoComplete="name"
                  maxLength={50}
                />
              </label>

              <label className="field">
                <span className="field-label">Bio</span>
                <textarea
                  className="input settings-textarea"
                  value={profile.description}
                  onChange={(e) => setProfile({ ...profile, description: e.target.value })}
                  placeholder="A sentence or two about you"
                  maxLength={BIO_MAX_LENGTH}
                />
                <span className="dialog-counter">{profile.description.length} / {BIO_MAX_LENGTH}</span>
              </label>

              <fieldset className="field settings-links">
                <legend className="field-label">Links</legend>
                {profile.links.map((link, index) => (
                  <div key={`profile-link-${index}`} className="settings-link-row">
                    <input
                      className="input"
                      value={link}
                      onChange={(e) => updateLink(index, e.target.value)}
                      placeholder="https://github.com/yourname"
                      aria-label={`Link ${index + 1}`}
                    />
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => setProfile((prev) => ({ ...prev, links: prev.links.filter((_, i) => i !== index) }))}
                      aria-label={`Remove link ${index + 1}`}
                    >
                      <FiTrash2 size={14} />
                    </button>
                  </div>
                ))}
                {profile.links.length < MAX_PROFILE_LINKS && (
                  <button
                    type="button"
                    className="btn-ghost settings-link-add"
                    onClick={() => setProfile((prev) => ({ ...prev, links: [...prev.links, ""] }))}
                  >
                    <FiPlus /> Add link
                  </button>
                )}
              </fieldset>

              <div className="settings-card-footer">
                {profileDirty && <span className="settings-unsaved">Unsaved changes</span>}
                {profileDirty && (
                  <button type="button" className="btn-ghost" onClick={() => setProfile(baselineProfile)}>
                    Discard
                  </button>
                )}
                <button type="submit" className="btn" disabled={!profileDirty || saving === "profile"}>
                  {saving === "profile" ? "Saving…" : "Save profile"}
                </button>
              </div>
            </form>
          )}

          {section === "account" && (
            <>
              <section className="panel settings-card">
                <h2 className="settings-card-title">Account</h2>
                <SettingRow
                  title="Username"
                  description={<>@{baselineUser?.username} · your profile is at /users/@{baselineUser?.username}</>}
                >
                  <button type="button" className="btn-secondary" onClick={changeUsername} disabled={saving === "username"}>
                    Change
                  </button>
                </SettingRow>
                <SettingRow
                  title="Google"
                  description={
                    baselineUser?.email
                      ? `Linked as ${baselineUser.email}. You can log in with Google.`
                      : googleEnabled
                        ? "Link your Google account to log in with it and add your email."
                        : "Logging in with Google isn't available right now."
                  }
                >
                  {baselineUser?.email ? (
                    <button type="button" className="btn-secondary" onClick={unlinkGoogle} disabled={saving === "email"}>
                      Unlink
                    </button>
                  ) : (
                    googleEnabled && (
                      <div className={saving === "email" ? "is-busy" : ""}>
                        <GoogleLogin onSuccess={linkGoogle} onError={() => showError("Couldn't link your Google account.")} text="continue_with" />
                      </div>
                    )
                  )}
                </SettingRow>
                <SettingRow
                  title="Invite link"
                  description={<>People who sign up through {inviteLink} are credited to you.</>}
                >
                  <button type="button" className="btn-secondary" onClick={copyInviteLink}>Copy link</button>
                </SettingRow>
              </section>

              <section className="panel settings-card settings-danger">
                <h2 className="settings-card-title">Delete account</h2>
                <SettingRow
                  title="Delete your account"
                  description="Permanently deletes your account and every project you own. This can't be undone."
                  danger
                >
                  <button type="button" onClick={deleteAccount} className="btn btn-danger" disabled={saving === "delete"}>
                    Delete account
                  </button>
                </SettingRow>
              </section>
            </>
          )}

          {section === "security" && (
            <section className="panel settings-card">
              <h2 className="settings-card-title">Security</h2>
              <SettingRow
                title="Password"
                description={hasPassword ? "Log in with your username and password." : "You don't have a password yet. You log in with Google or a passkey."}
              >
                <button type="button" className="btn-secondary" onClick={() => setPasswordOpen(true)}>
                  {hasPassword ? "Change" : "Set password"}
                </button>
              </SettingRow>

              <SettingRow title="Passkeys" description="Log in with your fingerprint, face or a security key instead of a password.">
                <button type="button" onClick={addPasskey} className="btn-secondary" disabled={saving === "passkey"}>
                  <FiPlus /> {saving === "passkey" ? "Waiting…" : "Add passkey"}
                </button>
              </SettingRow>
              {passkeys.length > 0 && (
                <ul className="passkey-list">
                  {passkeys.map((pk) => (
                    <li key={pk.id} className="passkey-item">
                      <FiKey />
                      <span className="passkey-name">{pk.device_name}</span>
                      <span className="settings-row-description">
                        Added {parseServerTime(pk.created_at)?.toLocaleDateString()}
                      </span>
                      <button type="button" onClick={() => removePasskey(pk)} className="btn-ghost danger" aria-label={`Remove ${pk.device_name}`}>
                        <FiTrash2 size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <SettingRow title="Log out everywhere" description="Lost a device, or logged in on a shared computer? This logs you out on all of them.">
                <button type="button" className="btn-secondary" onClick={logoutEverywhere}>
                  Log out everywhere
                </button>
              </SettingRow>
            </section>
          )}
        </div>
      </div>

      <ChangePasswordModal
        open={passwordOpen}
        hasPassword={hasPassword}
        saving={saving === "password"}
        onClose={() => setPasswordOpen(false)}
        onSubmit={changePassword}
      />
    </div>
  );
}
