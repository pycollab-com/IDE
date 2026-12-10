import { FiLogOut, FiMail, FiShield } from "react-icons/fi";
import { motion } from "framer-motion";
import usePageTitle from "../ui/usePageTitle";

export default function BannedPage({ user, onLogout }) {
  usePageTitle("Account banned");
  return (
    <div className="status-page">
      <motion.section
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
        className="panel status-card status-card-danger"
      >
        <div className="status-card-icon">
          <FiShield size={24} />
        </div>
        <div className="status-card-kicker">Account restricted</div>
        <h1 className="status-card-title">This account has been banned</h1>
        <p className="status-card-text">
          {user?.username ? `@${user.username}` : "This account"} no longer has access to PyCollab. If you think this is a
          mistake, email support to appeal.
        </p>
        <div className="status-card-actions">
          <a className="btn-secondary" href="mailto:support@pycollab.com">
            <FiMail size={16} /> support@pycollab.com
          </a>
          {onLogout && (
            <button type="button" className="btn-ghost" onClick={onLogout}>
              <FiLogOut size={16} /> Log out
            </button>
          )}
        </div>
      </motion.section>
    </div>
  );
}
