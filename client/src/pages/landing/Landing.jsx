import { useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { getToken } from "../../auth";
import usePageTitle from "../../ui/usePageTitle";
import LandingNav from "./LandingNav";
import LandingFooter from "./LandingFooter";
import Faq from "./Faq";
import Screen from "./Screen";
import ProductVideo from "./ProductVideo";
import { CROPS, SPIKE_SHOT, TOGETHER_VIDEO } from "./media";
import macIconUrl from "../../assets/pycollab-app-logo.png";
import "./Landing.css";

const POINTS = [
  ["Write together", "Everyone in the project types in the same files at once, with each cursor labelled by name."],
  ["Run anywhere", "Real Python runs in the browser, with live output and input(). Nothing to install."],
  ["Invite in seconds", "Share a six-character code or a link. Reset it whenever you like."],
  ["Keep what works", "Named checkpoints of the whole project, ready to compare and restore."],
];

export default function Landing() {
  const navigate = useNavigate();
  usePageTitle("");

  // Signed-in visitors belong on their dashboard.
  useEffect(() => {
    if (getToken()) navigate("/", { replace: true });
  }, [navigate]);

  return (
    <div className="lp">
      <LandingNav className="lp-nav" />

      <header className="lp-hero">
        <h1>Python, but multiplayer.</h1>
        <div className="lp-hero-side">
          <p>The collaborative Python editor for friends, classrooms and teams. One project, everyone typing at once, running right in the browser.</p>
          <div className="lp-actions">
            <Link to="/register" className="lp-btn">Start free</Link>
            <Link to="/login" className="lp-link">Log in</Link>
          </div>
        </div>
      </header>

      <section className="lp-field" aria-label="The PyCollab editor">
        <ProductVideo video={TOGETHER_VIDEO} />
      </section>

      <section className="lp-points" id="features">
        {POINTS.map(([title, text]) => (
          <div key={title}>
            <strong>{title}</strong>
            <p>{text}</p>
          </div>
        ))}
      </section>

      <section className="lp-row" id="classrooms">
        <div className="lp-copy">
          <p className="lp-label">For groups of every size</p>
          <h2>One project. Everyone's in it.</h2>
          <p>
            Two friends on a game, a whole class on one assignment, a club on a project that lasts all term. Share one
            code and everyone works in the same files from their own computer. Projects stay private until you publish
            them.
          </p>
        </div>
        <div className="lp-crops">
          <Screen item={CROPS.workspace} ratio="510 / 470" />
          <Screen item={CROPS.chat} ratio="720 / 640" />
        </div>
      </section>

      <section className="lp-row lp-row-flip" id="robotics">
        <div className="lp-copy">
          <p className="lp-label">Robotics</p>
          <h2>Room for robots, too.</h2>
          <p>
            Create a LEGO® SPIKE Prime or Pybricks project and the same editor talks to the hub over Bluetooth or USB:
            blocks or Python, keyboard driving, live sensor readings, and teammates running code from home with the
            host's OK.
          </p>
        </div>
        <Screen item={SPIKE_SHOT} />
      </section>

      <section className="lp-mac" aria-label="PyCollab for Mac">
        <img src={macIconUrl} alt="" width="88" height="88" loading="lazy" decoding="async" />
        <div>
          <p className="lp-label">PyCollab for Mac</p>
          <h2>No Wi-Fi at the competition? Keep coding.</h2>
          <p>Your projects stay on your Mac, ready to open, copy and run on a Pybricks hub with no internet.</p>
        </div>
        <Link to="/app" className="lp-btn">Get it for Mac</Link>
      </section>

      <section className="lp-faq" id="faq">
        <h2>Questions</h2>
        <Faq />
      </section>

      <section className="lp-final">
        <h2>Start a project. Send the code.</h2>
        <Link to="/register" className="lp-btn">Sign up free</Link>
      </section>

      <LandingFooter className="lp-footer" />
    </div>
  );
}
