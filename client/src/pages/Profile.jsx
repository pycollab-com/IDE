import { useState, useEffect, useRef } from "react";
import api from "../api";
import { resolveProfileId, toProfilePath } from "../utils/profileLinks";
import { parseSocialLink } from "../utils/socialLinks";
import { extractErrorDetail } from "../utils/apiErrors";
import { useParams, useNavigate, Link, useLocation } from "react-router-dom";
import { FiUserPlus, FiCalendar, FiX, FiMessageCircle, FiLink, FiMail } from "react-icons/fi";
// Brand icons sourced from Font Awesome Free via react-icons/fa6.
import {
  FaBehance,
  FaBitbucket,
  FaCodepen,
  FaDev,
  FaDiscord,
  FaDribbble,
  FaFacebook,
  FaGithub,
  FaGitlab,
  FaInstagram,
  FaLinkedin,
  FaMastodon,
  FaMedium,
  FaPinterest,
  FaRedditAlien,
  FaSnapchat,
  FaStackOverflow,
  FaSteam,
  FaTelegram,
  FaThreads,
  FaTiktok,
  FaTumblr,
  FaTwitch,
  FaVk,
  FaWhatsapp,
  FaXTwitter,
  FaYoutube,
} from "react-icons/fa6";
import { SiBuymeacoffee } from "react-icons/si";
import { motion } from "framer-motion";
import Modal from "../components/Modal";
import Avatar from "../components/Avatar";
import Layout from "../components/Layout";
import PublicHeader from "../components/PublicHeader";
import NotFound from "./NotFound";
import TeamBadge from "../components/TeamBadge";
import { toProjectPath } from "../projects/projectPaths";
import ProjectCard from "../components/ProjectCard";
import usePageTitle from "../ui/usePageTitle";
import { parseServerTime } from "../utils/relativeTime";

const SOCIAL_ICON_MAP = {
  github: FaGithub,
  gitlab: FaGitlab,
  bitbucket: FaBitbucket,
  linkedin: FaLinkedin,
  x: FaXTwitter,
  youtube: FaYoutube,
  instagram: FaInstagram,
  twitch: FaTwitch,
  tiktok: FaTiktok,
  facebook: FaFacebook,
  discord: FaDiscord,
  reddit: FaRedditAlien,
  threads: FaThreads,
  telegram: FaTelegram,
  snapchat: FaSnapchat,
  mastodon: FaMastodon,
  medium: FaMedium,
  devto: FaDev,
  behance: FaBehance,
  dribbble: FaDribbble,
  codepen: FaCodepen,
  "stack-overflow": FaStackOverflow,
  steam: FaSteam,
  pinterest: FaPinterest,
  tumblr: FaTumblr,
  vk: FaVk,
  whatsapp: FaWhatsapp,
  buymeacoffee: SiBuymeacoffee,
  mailto: FiMail,
};

const resolvePlatformIconKey = (link) => {
  if (link.platformId && SOCIAL_ICON_MAP[link.platformId]) return link.platformId;
  if (typeof link.href !== "string") return null;
  const href = link.href.toLowerCase();
  if (href.startsWith("mailto:")) return "mailto";
  if (href.includes("buymeacoffee.com")) return "buymeacoffee";
  return null;
};

function FaviconWithFallback({ link }) {
  const sources = Array.isArray(link?.faviconUrls) ? link.faviconUrls.filter(Boolean) : [];
  const [sourceIndex, setSourceIndex] = useState(0);
  if (sources.length === 0 || sourceIndex >= sources.length) {
    return <FiLink size={14} />;
  }
  return (
    <img
      className="profile-link-favicon"
      src={sources[sourceIndex]}
      alt=""
      loading="lazy"
      aria-hidden="true"
      onError={() => setSourceIndex((prev) => prev + 1)}
    />
  );
}


const formatJoinedDate = (createdAt) => {
  const parsed = parseServerTime(createdAt);
  if (!parsed) return null;
  return `Joined ${parsed.toLocaleDateString(undefined, { month: "long", year: "numeric" })}`;
};

export default function Profile({ user: currentUser, onLogout }) {
  const { userId } = useParams();
  const [resolvedUserId, setResolvedUserId] = useState(null);
  const [profileUser, setProfileUser] = useState(null);
  const [projects, setProjects] = useState([]);
  const [isFollowing, setIsFollowing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [stats, setStats] = useState({ followers: 0, following: 0 });
  const [modalType, setModalType] = useState(null); // "followers" or "following"
  const [modalUsers, setModalUsers] = useState([]);
  const [modalLoading, setModalLoading] = useState(false);
  const [actionError, setActionError] = useState("");
  const navigate = useNavigate();
  const location = useLocation();

  const isGuestView = !currentUser;
  const isMe = currentUser && profileUser && currentUser.id === profileUser.id;
  const loginPath = `/login?redirect=${encodeURIComponent(location.pathname)}`;
  usePageTitle(notFound ? "Page not found" : profileUser ? `${profileUser.display_name} (@${profileUser.username})` : "Profile");

  useEffect(() => {
    loadProfile();
  }, [userId]);

  // The handle the latest load was started for; results from older loads are ignored.
  const loadingHandleRef = useRef(null);

  const loadProfile = async () => {
    const handle = userId;
    loadingHandleRef.current = handle;
    const isCurrent = () => loadingHandleRef.current === handle;
    setLoading(true);
    setLoadFailed(false);
    setNotFound(false);
    try {
      const targetUserId = await resolveProfileId(handle, api);
      if (!isCurrent()) return;
      if (!targetUserId) {
        setNotFound(true);
        return;
      }
      const [uRes, pRes, statsRes] = await Promise.all([
        api.get(`/users/${targetUserId}`),
        api.get(`/users/${targetUserId}/projects`),
        api.get(`/users/${targetUserId}/stats`),
      ]);
      if (!isCurrent()) return;
      // Set together, so follow/followers actions always target the person on screen.
      setResolvedUserId(targetUserId);
      setProfileUser(uRes.data);
      setIsFollowing(Boolean(uRes.data?.is_following));
      setProjects(pRes.data);
      setStats(statsRes.data);
    } catch (e) {
      if (!isCurrent()) return;
      if (e?.response?.status === 404) {
        setNotFound(true);
        return;
      }
      setResolvedUserId(null);
      setProfileUser(null);
      setLoadFailed(true);
    } finally {
      if (isCurrent()) setLoading(false);
    }
  };

  const openModal = async (type) => {
    if (!resolvedUserId) return;
    setModalType(type);
    setModalLoading(true);
    try {
      const res = await api.get(`/users/${resolvedUserId}/${type}`);
      setModalUsers(res.data);
    } catch {
      setModalUsers([]);
    }
    setModalLoading(false);
  };

  const closeModal = () => {
    setModalType(null);
    setModalUsers([]);
  };

  const toggleFollow = async () => {
    if (!resolvedUserId || isGuestView) return;
    setActionError("");
    try {
      if (isFollowing) {
        await api.delete(`/users/${resolvedUserId}/follow`);
        setIsFollowing(false);
        setStats((prev) => ({ ...prev, followers: prev.followers - 1 }));
      } else {
        const res = await api.post(`/users/${resolvedUserId}/follow`);
        setIsFollowing(true);
        if (res.data.status !== "already followed") {
          setStats((prev) => ({ ...prev, followers: prev.followers + 1 }));
        }
      }
    } catch (e) {
      setActionError(extractErrorDetail(e, "Something went wrong. Try again."));
    }
  };

  const startConversation = async () => {
    if (!profileUser || isGuestView) return;
    setActionError("");
    try {
      const res = await api.post("/messages/conversation/start", {
        target_user_id: profileUser.id,
      });
      navigate(`/messages/${res.data.conversation.id}`);
    } catch (e) {
      setActionError(extractErrorDetail(e, "Something went wrong. Try again."));
    }
  };

  // Logged-in visitors get the app shell, logged-out ones the public header.
  const page = (content) =>
    isGuestView ? (
      <>
        <PublicHeader />
        {content}
      </>
    ) : (
      <Layout user={currentUser} onLogout={onLogout}>{content}</Layout>
    );

  if (notFound) return <NotFound />;

  if (loading) {
    return page(
      <div className="flex-center profile-loading">
        <div className="spinner" />
      </div>,
    );
  }

  if (!profileUser) {
    return page(
      <div className="status-page">
        <section className="panel status-card">
          <h1 className="status-card-title">Couldn't load this profile</h1>
          <p className="status-card-text">{loadFailed ? "Check your connection and try again." : "This person couldn't be found."}</p>
          <div className="status-card-actions">
            <button type="button" className="btn" onClick={loadProfile}>Try again</button>
          </div>
        </section>
      </div>,
    );
  }

  const joinedLabel = formatJoinedDate(profileUser.created_at);
  const profileBio = (profileUser.description || "").trim();
  const profileLinks = (Array.isArray(profileUser.links) ? profileUser.links : [])
    .map((link) => parseSocialLink(link))
    .filter((link) => link.href);

  const statButton = (type, count, label) => (
    <button type="button" className="profile-stat" onClick={() => openModal(type)}>
      <strong className="profile-meta-strong">{count}</strong> {label}
    </button>
  );

  return page(
    <motion.div className="container page-shell profile-page" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }}>
      <Modal open={Boolean(modalType)} onClose={closeModal} label={modalType === "followers" ? "Followers" : "Following"} className="panel modal-card profile-modal">
        <div className="profile-modal-header">
          <h2 className="profile-modal-title">{modalType === "followers" ? "Followers" : "Following"}</h2>
          <button className="btn-ghost modal-close" onClick={closeModal} aria-label="Close">
            <FiX size={20} />
          </button>
        </div>
        <div className="profile-modal-body">
          {modalLoading ? (
            <div className="flex-center profile-modal-empty"><div className="spinner" /></div>
          ) : modalUsers.length === 0 ? (
            <div className="muted profile-modal-empty">
              {modalType === "followers" ? "No followers yet." : "Not following anyone yet."}
            </div>
          ) : (
            modalUsers.map((u) => (
              <Link key={u.id} to={toProfilePath(u) || "#"} className="profile-modal-row" onClick={closeModal}>
                <Avatar user={u} className="profile-modal-avatar" />
                <div>
                  <div className="profile-modal-name">
                    {u.display_name}
                    {u.is_admin && <TeamBadge size={14} />}
                  </div>
                  <div className="muted">@{u.username}</div>
                </div>
              </Link>
            ))
          )}
        </div>
      </Modal>

      <div className="profile-grid">
        <motion.div className="panel profile-card" initial={{ y: 12, opacity: 0 }} animate={{ y: 0, opacity: 1 }}>
          <div className="profile-avatar-wrap">
            <Avatar user={profileUser} className="profile-avatar" />
          </div>
          <div className="profile-info">
            <div className="profile-info-header">
              <div>
                <div className="profile-name-row">
                  <h1 className="page-title">{profileUser.display_name}</h1>
                  {profileUser.is_admin && <TeamBadge size={28} />}
                </div>
                <p className="profile-handle muted">
                  @{profileUser.username}
                  {joinedLabel && (
                    <span className="profile-joined">
                      <FiCalendar size={13} /> {joinedLabel}
                    </span>
                  )}
                </p>
              </div>
              {isMe ? (
                <Link className="btn-secondary" to="/settings">Edit profile</Link>
              ) : isGuestView ? (
                <div className="profile-actions">
                  <Link className="btn-secondary" to={loginPath}>
                    <FiMessageCircle /> Message
                  </Link>
                  <Link className="btn" to={loginPath}>
                    <FiUserPlus /> Follow
                  </Link>
                </div>
              ) : (
                <div className="profile-actions">
                  <button className="btn-secondary" onClick={startConversation}>
                    <FiMessageCircle /> Message
                  </button>
                  {isFollowing ? (
                    <button className="btn-secondary profile-unfollow" onClick={toggleFollow} aria-label={`Unfollow @${profileUser.username}`}>
                      <span className="profile-unfollow-idle">Following</span>
                      <span className="profile-unfollow-hover">Unfollow</span>
                    </button>
                  ) : (
                    <button className="btn" onClick={toggleFollow}>
                      <FiUserPlus /> Follow
                    </button>
                  )}
                  {actionError && <div className="field-error" role="alert">{actionError}</div>}
                </div>
              )}
            </div>

            <div className="profile-stats-row">
              {statButton("followers", stats.followers, stats.followers === 1 ? "follower" : "followers")}
              {statButton("following", stats.following, "following")}
            </div>

            {(profileBio || isMe) && (
              <p className="profile-description-text">
                {profileBio || (
                  <span className="muted">
                    No bio yet. <Link to="/settings">Add one</Link>
                  </span>
                )}
              </p>
            )}

            {profileLinks.length > 0 && (
              <div className="profile-links-list">
                {profileLinks.map((link, index) => {
                  const iconKey = resolvePlatformIconKey(link);
                  const PlatformIcon = iconKey ? SOCIAL_ICON_MAP[iconKey] : null;
                  const linkLabel = link.platformLabel
                    ? `${link.platformLabel}${link.handle ? `: ${link.handle}` : ""}`
                    : link.displayText;
                  return (
                    <a
                      key={`${link.href}-${index}`}
                      className={`profile-link-chip ${PlatformIcon ? "profile-link-chip-icon" : "profile-link-chip-text"}`}
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={linkLabel}
                      aria-label={linkLabel}
                    >
                      {PlatformIcon ? (
                        <PlatformIcon size={16} />
                      ) : (
                        <>
                          <FaviconWithFallback link={link} />
                          <span>{link.displayText}</span>
                        </>
                      )}
                    </a>
                  );
                })}
              </div>
            )}
          </div>
        </motion.div>
      </div>

      <section className="panel profile-projects" aria-labelledby="profile-projects-title">
        <div className="panel-header">
          <h2 id="profile-projects-title" className="panel-title">Public projects</h2>
        </div>
        <div className="panel-body">
          {projects.length > 0 ? (
            <div className="project-grid">
              {projects.map((p) => (
                <ProjectCard
                  key={p.id}
                  project={p}
                  href={isGuestView ? `/login?redirect=${encodeURIComponent(toProjectPath(p))}` : undefined}
                />
              ))}
            </div>
          ) : (
            <div className="empty-state">
              {isMe ? "You have no public projects. Make one public from its menu on your dashboard." : "No public projects yet."}
            </div>
          )}
        </div>
      </section>
    </motion.div>,
  );
}
