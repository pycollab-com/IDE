import { FiUser } from "react-icons/fi";
import { avatarUrl } from "../utils/profileLinks";

// A user's profile picture, or their initial when they haven't uploaded one.
export default function Avatar({ user, className = "" }) {
  const src = avatarUrl(user?.profile_picture_path);
  const initial = (user?.display_name || user?.username || "").trim()[0]?.toUpperCase();
  return (
    <span className={`avatar ${className}`} aria-hidden="true">
      {src ? <img src={src} alt="" /> : initial || <FiUser />}
    </span>
  );
}
