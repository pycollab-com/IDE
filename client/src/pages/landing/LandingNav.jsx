import { Link } from "react-router-dom";
import "./LandingNav.css";

// Shared nav. Pages style it through the className they pass.
export default function LandingNav({ className = "" }) {
  return (
    <nav className={`ln ${className}`.trim()}>
      <Link to="/" className="ln-logo" aria-label="PyCollab home">PyCollab</Link>
      <div className="ln-actions">
        <Link to="/login" className="ln-login">Log in</Link>
        <Link to="/register" className="ln-cta">Sign up free</Link>
      </div>
    </nav>
  );
}
