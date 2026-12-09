import { Link } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { FiAlertCircle, FiArrowLeft } from "react-icons/fi";
import "./auth.css";

export function GoogleGlyph() {
  return (
    <svg className="ap-google-glyph" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.2 0 6 1.1 8.2 3.2l6.1-6.1C34.5 3.1 29.7 1 24 1 14.6 1 6.6 6.6 2.8 14.7l7.1 5.5C11.7 13.8 17.3 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.7-.1-2.9-.5-4.2H24v8h12.9c-.3 2-.8 3.4-2 4.6l6.9 5.4c4-3.7 4.7-9.2 4.7-13.8z" />
      <path fill="#FBBC05" d="M10 27.8c-.5-1.6-.8-3.3-.8-5s.3-3.4.8-5L2.8 12.3C1 15.8 0 19.8 0 22.8s1 7 2.8 10.5l7.2-5.5z" />
      <path fill="#34A853" d="M24 47c6.5 0 11.9-2.1 15.9-5.7L33 35.9c-2 1.4-4.6 2.3-9 2.3-6.7 0-12.3-4.3-14.2-10.2l-7.1 5.5C6.6 41.4 14.6 47 24 47z" />
    </svg>
  );
}

function CodePreview() {
  return (
    <div className="ap-code" aria-hidden="true">
      <div className="ap-code-bar">
        <div className="ap-code-dots"><span /><span /><span /></div>
        <span className="ap-code-name">main.py</span>
        <span className="ap-code-live">● Live</span>
      </div>
      <div className="ap-code-body">
        <div className="ap-code-line">
          <span className="ap-ck">def</span>{" "}greet(name):
        </div>
        <div className="ap-code-line">
          {"  "}<span className="ap-ck">print</span>(<span className="ap-cs">f"Hi {"{name}"}!"</span>)
          <span className="ap-cur ap-cur-a"><span>You</span></span>
        </div>
        <div className="ap-code-line">
          {"  "}<span className="ap-cc"># edits show up for everyone</span>
        </div>
        <div className="ap-code-line">
          greet(<span className="ap-cs">"team"</span>)
          <span className="ap-cur ap-cur-b"><span>Teammate</span></span>
        </div>
      </div>
    </div>
  );
}

// Shared frame for the login and sign-up pages: brand panel on the left, form card on the right.
export default function AuthLayout({ tagline, kicker, title, subtitle, children }) {
  return (
    <div className="ap">
      <div className="ap-left">
        <div className="ap-left-top">
          <Link to="/welcome" className="ap-back"><FiArrowLeft size={14} /> Back to home</Link>
        </div>

        <div className="ap-brand">
          <div className="ap-logo">PyCollab</div>
          <p className="ap-tagline">{tagline}</p>
        </div>

        <ul className="ap-features">
          <li><span className="ap-dot" /><span>See each other's cursors as you type</span></li>
          <li><span className="ap-dot" /><span>Run Python right in the browser</span></li>
          <li><span className="ap-dot" /><span>Invite people with a 6-character code</span></li>
        </ul>

        <CodePreview />

        <p className="ap-footnote">Free · Nothing to install</p>
      </div>

      <div className="ap-right">
        <motion.div
          className="ap-card"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
        >
          <Link to="/welcome" className="ap-mobile-back"><FiArrowLeft size={14} /> Back to home</Link>
          <div className="ap-head">
            {kicker && <div className="ap-kicker">{kicker}</div>}
            <h1 className="ap-title">{title}</h1>
            {subtitle && <p className="ap-sub">{subtitle}</p>}
          </div>
          {children}
        </motion.div>
      </div>
    </div>
  );
}

export function AuthError({ error }) {
  return (
    <AnimatePresence>
      {error && (
        <motion.div
          className="alert alert-error"
          role="alert"
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
        >
          <FiAlertCircle size={15} /> {error}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
