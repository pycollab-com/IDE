import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { FaGithub, FaInstagram, FaLinkedin } from "react-icons/fa6";
import { trackOutboundClicks } from "./behaviour";
import "./LandingFooter.css";

const SOCIAL = [
  { name: "GitHub", href: "https://github.com/pycollab-com", Icon: FaGithub },
  { name: "LinkedIn", href: "https://www.linkedin.com/company/pycollab", Icon: FaLinkedin },
  { name: "Instagram", href: "https://www.instagram.com/pycollab", Icon: FaInstagram },
];

// Shared footer. It inherits the page's text colour from the className passed in.
export default function LandingFooter({ className = "" }) {
  const footerRef = useRef(null);

  useEffect(() => trackOutboundClicks(footerRef.current), []);

  return (
    <footer ref={footerRef} className={`lf ${className}`.trim()}>
      <div className="lf-top">
        <nav className="lf-social" aria-label="PyCollab elsewhere">
          {SOCIAL.map(({ name, href, Icon }) => (
            <a
              key={name}
              href={href}
              target="_blank"
              rel="noreferrer"
              aria-label={name}
              title={name}
              data-outbound={name.toLowerCase()}
            >
              <Icon aria-hidden="true" />
            </a>
          ))}
        </nav>
      </div>
      <div className="lf-bottom">
        <p>
          © {new Date().getFullYear()} PyCollab · <Link to="/privacy">Privacy</Link>
        </p>
        <p className="lf-legal">
          LEGO® and SPIKE™ are trademarks of the LEGO Group, which does not sponsor or endorse PyCollab. Pybricks is
          an independent open-source project.
        </p>
      </div>
    </footer>
  );
}
