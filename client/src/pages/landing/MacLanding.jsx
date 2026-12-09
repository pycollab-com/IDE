import { useState } from "react";
import { Link } from "react-router-dom";
import { FiCheck, FiCopy, FiDownload } from "react-icons/fi";
import LandingNav from "./LandingNav";
import LandingFooter from "./LandingFooter";
import logoUrl from "../../assets/pycollab-app-logo.png";
import usePageTitle from "../../ui/usePageTitle";
import "./Landing.css";
import "./MacLanding.css";

// PyCollab for Mac is the pycollab-com/IDE repo. The installed app is still
// called "PyCollab IDE", so the install command has to use that name.
const DOWNLOAD_URL = "https://github.com/pycollab-com/IDE/releases/latest/download/PyCollab.IDE.dmg";
// Clears the quarantine flag macOS puts on downloads, which is what blocks an
// app that isn't notarized from opening.
const UNQUARANTINE_COMMAND = 'xattr -dr com.apple.quarantine "/Applications/PyCollab IDE.app"';
const BUY_ME_A_COFFEE_URL = "https://buymeacoffee.com/adamzafir";

const POINTS = [
  ["Saved for later", "Every project you open while online is kept on your Mac, so you can still open it with no internet."],
  ["Local copies", "Need to change something offline? Make a local copy. It stays on your Mac and never overwrites the online project."],
  ["Hubs over Bluetooth", "Connect to a Pybricks hub and run your program on it, no internet needed."],
  ["Same PyCollab online", "Sign in with your PyCollab account. Online, sharing and live editing work just like the website."],
];

function CopyCommand({ command }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked: the command is still there to select by hand.
    }
  };
  return (
    <div className="mac-command">
      <code>{command}</code>
      <button type="button" onClick={copy} aria-label={copied ? "Copied" : "Copy command"}>
        {copied ? <FiCheck aria-hidden="true" /> : <FiCopy aria-hidden="true" />}
        <span>{copied ? "Copied" : "Copy"}</span>
      </button>
    </div>
  );
}

// Scrolls to the install steps without putting #install in the URL.
const showInstallSteps = () => document.getElementById("install")?.scrollIntoView({ behavior: "smooth" });

export default function MacLanding() {
  usePageTitle("PyCollab for Mac");
  return (
    <div className="lp">
      <LandingNav className="lp-nav" />

      <header className="lp-hero mac-hero">
        <h1>No Wi-Fi?<br /> Keep coding.</h1>
        <img className="mac-icon" src={logoUrl} alt="" width="160" height="160" />
        <p className="mac-sub">Your projects, saved on your Mac for when the internet drops out.</p>
        <div className="mac-get">
          <div className="lp-actions">
            <a href={DOWNLOAD_URL} className="lp-btn mac-download">
              <FiDownload aria-hidden="true" /> Download for Mac
            </a>
            <button type="button" className="lp-link mac-jump" onClick={showInstallSteps}>How to open it</button>
          </div>
          <p className="mac-phone">On your phone? Open this page on your Mac to download it.</p>
        </div>
      </header>

      <section className="lp-points" id="features">
        {POINTS.map(([title, text]) => (
          <div key={title}>
            <strong>{title}</strong>
            <p>{text}</p>
          </div>
        ))}
      </section>

      <section className="lp-row mac-install" id="install">
        <div className="lp-copy">
          <p className="lp-label">Installing</p>
          <h2>Opening it the first time.</h2>
          <p>
            macOS blocks apps that haven't been notarized by Apple, so the first launch takes one extra step. After that
            it opens like any other app.
          </p>
        </div>
        <div className="mac-steps">
          <ol>
            <li>
              <div>Open <strong>PyCollab.IDE.dmg</strong> and drag <strong>PyCollab IDE</strong> into Applications.</div>
            </li>
            <li>
              <div>
                Open Terminal, paste this and press Return:
                <CopyCommand command={UNQUARANTINE_COMMAND} />
              </div>
            </li>
            <li>
              <div>Open <strong>PyCollab IDE</strong> from Applications.</div>
            </li>
          </ol>
          <p className="mac-alt">
            Rather not use Terminal? Try to open the app once and close the warning, then go to{" "}
            <strong>System Settings → Privacy &amp; Security</strong>, scroll down and click <strong>Open Anyway</strong>.
          </p>
          <div className="mac-why">
            <strong>Why the extra step?</strong>
            <p>
              Apple only stops warning about an app once its developer pays $99 a year to have it notarized. PyCollab is
              free and we don't charge for anything, so we haven't paid it yet. The command above removes the
              "downloaded from the internet" flag, which tells your Mac you trust this download. If you'd like to help
              us get there, <a href={BUY_ME_A_COFFEE_URL} target="_blank" rel="noreferrer">buy us a coffee</a>.
            </p>
          </div>
        </div>
      </section>

      <section className="lp-final">
        <h2>Not on a Mac?</h2>
        <Link to="/register" className="lp-btn">Use PyCollab in the browser</Link>
      </section>

      <LandingFooter className="lp-footer" />
    </div>
  );
}
