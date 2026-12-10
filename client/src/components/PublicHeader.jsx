import { Link, useLocation } from "react-router-dom";

// Top bar for pages a logged-out visitor can see, so they're never at a dead end.
export default function PublicHeader() {
  const location = useLocation();
  const redirect = `?redirect=${encodeURIComponent(location.pathname)}`;
  return (
    <header className="public-header">
      <Link to="/welcome" className="public-header-logo text-gradient">PyCollab</Link>
      <nav className="public-header-actions">
        <Link to={`/login${redirect}`} className="btn-ghost">Log in</Link>
        <Link to={`/register${redirect}`} className="btn">Sign up free</Link>
      </nav>
    </header>
  );
}
