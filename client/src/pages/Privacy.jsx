import { Link } from "react-router-dom";
import { FiArrowLeft } from "react-icons/fi";

// Keep in step with server/analytics.py: this page is the public list of what it records.
const SECTIONS = [
  {
    title: "When you visit without an account",
    items: [
      "The page you arrived on, the website that linked you here (its domain only), and any campaign tags in the link (utm_source, utm_medium, utm_campaign) or invite code (?ref=).",
      "Your country, worked out from your IP address. The IP address itself is never stored.",
      "Your browser's timezone and language, and whether you're on a phone, tablet or computer, plus the browser and operating system family.",
      "Whether that visit reached the sign-up page and whether it ended in a new account.",
      "We skip this visit count entirely if your browser sends Do Not Track or Global Privacy Control.",
    ],
  },
  {
    title: "When you sign up",
    items: [
      "The details above from your first visit, so we know which channels bring people to PyCollab, and who invited you, if you came through a share link or invite link.",
      "Your optional answers to \"How did you find PyCollab?\" and \"I'm a…\" at the start of onboarding.",
    ],
  },
  {
    title: "While you use PyCollab",
    items: [
      "Which hours you have PyCollab open, with your country, device type, browser and operating system family. This is how we count daily and monthly active users.",
      "Product events: sign-ins, projects created or deleted, sharing, onboarding progress, searches, and how long editing and voice sessions last.",
      "Code runs: which runtime, whether the run succeeded, how long it took, whether it used input(), and the name of the exception if it failed (for example ZeroDivisionError). Your code, its output and your file names never leave your browser.",
      "Robotics hubs: whether connecting succeeded, and the hub model and firmware version. Never the hub's name.",
      "Errors in the PyCollab app itself: the error type and the page it happened on.",
    ],
  },
];

export default function Privacy() {
  return (
    <main className="container page-shell privacy-page">
      <Link to="/welcome" className="privacy-back"><FiArrowLeft /> Back</Link>
      <h1 className="page-title">What PyCollab collects</h1>
      <p className="page-subtitle">
        PyCollab keeps its own first-party analytics so we can understand how people find and use it.
        There are no advertising trackers, third-party cookies or analytics companies involved.
      </p>
      {SECTIONS.map((section) => (
        <section key={section.title} className="panel privacy-section">
          <h2>{section.title}</h2>
          <ul>
            {section.items.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </section>
      ))}
      <section className="panel privacy-section">
        <h2>How long it is kept</h2>
        <ul>
          <li>Visit records and events are deleted after 400 days.</li>
          <li>Deleting your account deletes everything above that is linked to you. We keep only anonymous records that an account was created and later deleted (with its age, country and how it found us), and any moderation actions taken, without your name or username.</li>
          <li>Country lookups use the DB-IP Lite database (IP geolocation by <a href="https://db-ip.com" target="_blank" rel="noreferrer">DB-IP</a>), which runs on our own server.</li>
        </ul>
      </section>
    </main>
  );
}
