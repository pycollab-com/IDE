import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import {
  FiArrowRight,
  FiArrowLeft,
  FiZap,
  FiHome,
  FiLink,
  FiCompass,
  FiSettings,
  FiCheck,
} from "react-icons/fi";
import api from "../api";
import { track } from "../analytics";
import usePageTitle from "../ui/usePageTitle";
import "./onboarding.css";

const EASE = [0.16, 1, 0.3, 1];

/* ------------------------------------------------------------------ */
/* Typewriter — drives the welcome + terminal "live typing" feel       */
/* ------------------------------------------------------------------ */
function useTypewriter(lines, { charDelay = 42, lineDelay = 520, loopDelay = 2400, reduced } = {}) {
  const [state, setState] = useState({ li: 0, ci: 0, done: [] });

  useEffect(() => {
    if (reduced) return undefined;
    const { li, ci, done } = state;
    if (li >= lines.length) {
      const t = setTimeout(() => setState({ li: 0, ci: 0, done: [] }), loopDelay);
      return () => clearTimeout(t);
    }
    const full = lines[li];
    if (ci < full.length) {
      const t = setTimeout(() => setState((s) => ({ ...s, ci: s.ci + 1 })), charDelay);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => setState({ li: li + 1, ci: 0, done: [...done, full] }), lineDelay);
    return () => clearTimeout(t);
  }, [state, lines, charDelay, lineDelay, loopDelay, reduced]);

  if (reduced) return { done: lines, current: "", typing: false };
  const current = state.li < lines.length ? lines[state.li].slice(0, state.ci) : "";
  return { done: state.done, current, typing: state.li < lines.length };
}

/* ------------------------------------------------------------------ */
/* Animated demos                                                      */
/* ------------------------------------------------------------------ */
const WELCOME_LINES = ["name = input(\"What's your name? \")", "print(f\"Hi {name}, let's code together!\")"];

function WelcomeVisual({ reduced }) {
  const { done, current, typing } = useTypewriter(WELCOME_LINES, { reduced });
  return (
    <div className="ob-demo ob-welcome" aria-hidden="true">
      <div className="ob-win-bar">
        <span className="ob-dots"><i /><i /><i /></span>
        <span className="ob-win-name">main.py</span>
        <span className="ob-live"><span className="ob-live-dot" /> live</span>
      </div>
      <div className="ob-welcome-body">
        {done.map((line, i) => (
          <div key={i} className="ob-welcome-line"><span className="ob-prompt">›</span> {line}</div>
        ))}
        {typing && (
          <div className="ob-welcome-line">
            <span className="ob-prompt">›</span> {current}
            <span className="ob-type-caret" />
          </div>
        )}
      </div>
      <motion.div
        className="ob-welcome-glow"
        animate={reduced ? {} : { opacity: [0.35, 0.75, 0.35] }}
        transition={{ duration: 4, repeat: Infinity, ease: "easeInOut" }}
      />
    </div>
  );
}

const CODE_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";
const TARGET_CODE = "k7m3qp";

function ShareCode({ reduced }) {
  const [code, setCode] = useState(reduced ? TARGET_CODE : "······");
  const [locked, setLocked] = useState(reduced);

  useEffect(() => {
    if (reduced) return undefined;
    let frame = 0;
    const total = 26;
    const id = setInterval(() => {
      frame += 1;
      if (frame >= total) {
        setCode(TARGET_CODE);
        setLocked(true);
        clearInterval(id);
        return;
      }
      const settled = Math.floor((frame / total) * TARGET_CODE.length);
      setCode(TARGET_CODE.split("").map((ch, i) => (i < settled ? ch : CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)])).join(""));
    }, 70);
    return () => clearInterval(id);
  }, [reduced]);

  return (
    <div className={`ob-share ${locked ? "locked" : ""}`}>
      <FiLink size={15} />
      <span className="ob-share-label">Share code</span>
      <span className="ob-share-code">{code}</span>
      <AnimatePresence>
        {locked && (
          <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} className="ob-share-check">
            <FiCheck size={15} />
          </motion.span>
        )}
      </AnimatePresence>
    </div>
  );
}

function CollabDemo({ reduced }) {
  return (
    <div className="ob-demo ob-collab" aria-hidden="true">
      <div className="ob-win-bar">
        <span className="ob-dots"><i /><i /><i /></span>
        <span className="ob-win-name">main.py</span>
        <span className="ob-presence">
          <span className="ob-ava a">Y</span>
          <span className="ob-ava b">M</span>
          <span className="ob-presence-label">2 online</span>
        </span>
      </div>
      <div className="ob-code">
        <div className="ob-line"><span className="kw">def</span> greet(name):</div>
        <div className="ob-line">
          {"    "}<span className="kw">return</span> <span className="str">f"Hi {"{name}"}!"</span>
          <motion.span
            className="ob-caret a"
            animate={reduced ? {} : { opacity: [0, 1, 1, 0], y: [0, 0, 0, 0], x: [0, 8, 4, 0] }}
            transition={{ duration: 3.4, repeat: Infinity, ease: "easeInOut" }}
          >
            <span>You</span>
          </motion.span>
        </div>
        <div className="ob-line"><span className="cmt"># edits sync instantly</span></div>
        <div className="ob-line">
          greet(<span className="str">"team"</span>)
          <motion.span
            className="ob-caret b"
            animate={reduced ? {} : { opacity: [0, 0, 1, 1, 0], x: [0, 0, -14, 6, 6] }}
            transition={{ duration: 3.4, repeat: Infinity, ease: "easeInOut" }}
          >
            <span>Maya</span>
          </motion.span>
        </div>
      </div>
      <ShareCode reduced={reduced} />
    </div>
  );
}

const TERMINAL_LINES = ["$ python main.py", "What's your name? Ada", "Hi Ada, let's code together!"];
const lineClass = (t) => (t.startsWith("$") ? "prompt" : t.startsWith("Hi ") ? "ok" : "out");

function TerminalDemo({ reduced }) {
  const { done, current, typing } = useTypewriter(TERMINAL_LINES, { charDelay: 38, lineDelay: 620, loopDelay: 2600, reduced });
  return (
    <div className="ob-demo ob-terminal" aria-hidden="true">
      <div className="ob-win-bar">
        <span className="ob-dots"><i /><i /><i /></span>
        <span className="ob-win-name">Console</span>
        <span className="ob-live"><span className="ob-live-dot" /> running</span>
      </div>
      <div className="ob-term-body">
        {done.map((t, i) => (
          <div key={i} className={`ob-term-line ${lineClass(t)}`}>{t}</div>
        ))}
        {typing && (
          <div className={`ob-term-line ${lineClass(current || "$")}`}>
            {current}
            <span className="ob-type-caret" />
          </div>
        )}
      </div>
    </div>
  );
}

function HubDemo({ reduced }) {
  const [pct, setPct] = useState(reduced ? 100 : 0);
  useEffect(() => {
    if (reduced) return undefined;
    const id = setInterval(() => setPct((p) => (p >= 100 ? 0 : Math.min(100, p + 4))), 90);
    return () => clearInterval(id);
  }, [reduced]);
  const flashing = pct >= 100;

  return (
    <div className="ob-demo ob-hub-stage" aria-hidden="true">
      <div className="ob-hub-rings">
        {[0, 1, 2].map((i) => (
          <motion.span
            key={i}
            className="ob-ring"
            animate={reduced ? {} : { scale: [0.6, 1.7], opacity: [0.5, 0] }}
            transition={{ duration: 2.4, repeat: Infinity, delay: i * 0.8, ease: "easeOut" }}
          />
        ))}
      </div>
      <motion.div
        className="ob-hub"
        animate={reduced ? {} : { y: [0, -10, 0] }}
        transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
      >
        <FiZap size={34} />
        <span className={`ob-hub-led ${flashing ? "done" : ""}`} />
      </motion.div>
      <div className="ob-hub-download">
        <div className="ob-hub-track"><span className="ob-hub-fill" style={{ width: `${pct}%` }} /></div>
        <span className="ob-hub-status">{flashing ? "Running on the hub ✓" : `Sending to the hub… ${pct}%`}</span>
      </div>
    </div>
  );
}

const FEATURES = [
  { icon: <FiHome size={16} />, title: "Dashboard", text: "Create & open projects" },
  { icon: <FiLink size={16} />, title: "Share", text: "Invite people with a share code" },
  { icon: <FiCompass size={16} />, title: "Explore", text: "See what others are building" },
  { icon: <FiSettings size={16} />, title: "Settings", text: "Add a photo and a bio" },
];

function FinishVisual() {
  return (
    <div className="ob-demo ob-finish" aria-hidden="true">
      {FEATURES.map((f, i) => (
        <motion.div
          key={f.title}
          className="ob-feature"
          initial={{ opacity: 0, scale: 0.9, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ delay: 0.15 + i * 0.1, ease: EASE }}
        >
          <span className="ob-feature-icon">{f.icon}</span>
          <span className="ob-feature-title">{f.title}</span>
          <span className="ob-feature-text">{f.text}</span>
        </motion.div>
      ))}
    </div>
  );
}

function Aurora({ reduced }) {
  return (
    <div className="ob-aurora" aria-hidden="true">
      <span className="ob-orb a" />
      <span className="ob-orb b" />
      <span className="ob-orb c" />
      <span className="ob-grid" />
      {!reduced &&
        [0, 1, 2, 3, 4, 5].map((i) => (
          <motion.span
            key={i}
            className="ob-particle"
            style={{ left: `${8 + i * 16}%`, top: `${20 + (i % 3) * 24}%` }}
            animate={{ y: [0, -26, 0], opacity: [0, 0.7, 0] }}
            transition={{ duration: 6 + i, repeat: Infinity, delay: i * 0.9, ease: "easeInOut" }}
          />
        ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Animation variants                                                  */
/* ------------------------------------------------------------------ */
const slide = {
  enter: (dir) => ({ opacity: 0, x: dir > 0 ? 70 : -70 }),
  center: { opacity: 1, x: 0 },
  exit: (dir) => ({ opacity: 0, x: dir > 0 ? -70 : 70 }),
};
const copyStagger = { hidden: {}, show: { transition: { staggerChildren: 0.09, delayChildren: 0.08 } } };
const copyItem = { hidden: { opacity: 0, y: 16 }, show: { opacity: 1, y: 0, transition: { ease: EASE, duration: 0.55 } } };

/* ------------------------------------------------------------------ */
/* "How did you find PyCollab?" — shown before the tour                */
/* ------------------------------------------------------------------ */
const HEARD_FROM = [
  ["search", "Search engine"], ["youtube", "YouTube"], ["tiktok", "TikTok"], ["instagram", "Instagram"],
  ["reddit", "Reddit"], ["linkedin", "LinkedIn"], ["x", "X / Twitter"], ["discord", "Discord"],
  ["friend", "Friend or classmate"], ["teacher", "Teacher or school"], ["robotics", "Robotics team or competition"],
  ["github", "GitHub"], ["ai_assistant", "AI assistant"], ["article", "Blog or article"], ["other", "Somewhere else"],
];
const ROLES = [
  ["student", "Student"], ["teacher", "Teacher"], ["coach", "Robotics coach or mentor"],
  ["hobbyist", "Hobbyist"], ["professional", "Professional developer"], ["other", "Something else"],
];
const TOUR_STEP_NAMES = ["welcome", "collaborate", "run", "robots", "ready"];

function ChoiceGroup({ legend, options, value, onChange }) {
  return (
    <fieldset className="ob-fieldset">
      <legend>{legend}</legend>
      <div className="ob-chips">
        {options.map(([key, label]) => (
          <button key={key} type="button" className="ob-chip" aria-pressed={value === key} onClick={() => onChange(value === key ? null : key)}>
            {label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function SurveyPanel({ firstName, onDone }) {
  const [heardFrom, setHeardFrom] = useState(null);
  const [other, setOther] = useState("");
  const [role, setRole] = useState(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setSaving(true);
    try {
      await api.post("/users/me/survey", {
        heard_from: heardFrom,
        heard_from_other: heardFrom === "other" ? other : null,
        role,
      });
    } catch {
      // Optional question: never block onboarding on it.
    }
    onDone();
  };

  return (
    <motion.section
      className="ob-panel"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: -60 }}
      transition={{ duration: 0.5, ease: EASE }}
    >
      <motion.div className="ob-copy" variants={copyStagger} initial="hidden" animate="show">
        <motion.span className="ob-kicker" variants={copyItem}>Before the tour</motion.span>
        <motion.h1 className="ob-title" variants={copyItem}>How did you find PyCollab, {firstName}?</motion.h1>
        <motion.p className="ob-sub" variants={copyItem}>
          Optional. It tells us where to reach more people like you. <Link to="/privacy" className="ob-link">What we collect</Link>
        </motion.p>
      </motion.div>
      <div className="ob-survey">
        <ChoiceGroup legend="I heard about it from" options={HEARD_FROM} value={heardFrom} onChange={setHeardFrom} />
        {heardFrom === "other" && (
          <input className="input" maxLength={120} placeholder="Where did you hear about us?" value={other}
            onChange={(e) => setOther(e.target.value)} autoFocus aria-label="Where did you hear about PyCollab?" />
        )}
        <ChoiceGroup legend="I'm a" options={ROLES} value={role} onChange={setRole} />
        <div className="ob-survey-actions">
          <button className="btn-ghost btn-lg" type="button" onClick={onDone}>Skip</button>
          <button className="btn btn-lg" type="button" onClick={submit} disabled={saving || (!heardFrom && !role)}>
            Continue <FiArrowRight size={15} />
          </button>
        </div>
      </div>
    </motion.section>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */
export default function Onboarding({ user }) {
  const navigate = useNavigate();
  const reduced = useReducedMotion();
  usePageTitle("Welcome");
  const [[step, dir], setStep] = useState([0, 0]);
  const [surveyOpen, setSurveyOpen] = useState(true);

  const firstName = useMemo(() => {
    const name = (user?.display_name || "").trim().split(/\s+/)[0];
    return name || user?.username || "there";
  }, [user]);

  const steps = [
    {
      title: <>Hi {firstName} <span className="ob-wave">👋</span></>,
      sub: "PyCollab lets you write and run Python with other people, right in your browser. Here's a 30-second tour.",
      visual: <WelcomeVisual reduced={reduced} />,
    },
    {
      title: "Code together",
      sub: "Share a project's 6-character code and anyone with it can join and edit with you. You'll see each other's cursors as you type.",
      visual: <CollabDemo reduced={reduced} />,
    },
    {
      title: "Run Python in your browser",
      sub: "Press Run and your code runs right in the browser, with nothing to install. input() works too.",
      visual: <TerminalDemo reduced={reduced} />,
    },
    {
      title: "Program LEGO robots",
      sub: "Pybricks and SPIKE projects let you program LEGO hubs with blocks or Python, and run the code on the hub over Bluetooth or USB.",
      visual: <HubDemo reduced={reduced} />,
    },
    {
      kicker: "That's it",
      title: <>You're ready, {firstName}</>,
      sub: "Start your first project, or join someone else's with their share code from the dashboard.",
      visual: <FinishVisual />,
    },
  ];

  const TOTAL = steps.length;
  const isLast = step === TOTAL - 1;
  const s = steps[step];

  const go = (target) => setStep([Math.max(0, Math.min(TOTAL - 1, target)), target > step ? 1 : -1]);

  useEffect(() => {
    track("onboarding_step", surveyOpen ? { step: 0, name: "survey" } : { step: step + 1, name: TOUR_STEP_NAMES[step] });
  }, [step, surveyOpen]);

  // Finishing opens the dashboard's New project dialog, so they choose a name and type.
  const finish = () => {
    localStorage.removeItem("pycollab:onboardingPending");
    track("onboarding_finished", { outcome: "completed" });
    navigate("/?new=1");
  };

  const skip = () => {
    localStorage.removeItem("pycollab:onboardingPending");
    track("onboarding_finished", { outcome: "skipped" });
    navigate("/");
  };

  useEffect(() => {
    const onKey = (e) => {
      if (surveyOpen) return;
      // Leave keys alone while a control has focus, so Enter activates it.
      if (e.target instanceof Element && e.target.closest("button, a, input")) return;
      if (e.key === "Escape") skip();
      if (e.key === "Enter" || e.key === "ArrowRight") {
        e.preventDefault();
        isLast ? finish() : go(step + 1);
      }
      if (e.key === "ArrowLeft") go(step - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, isLast, surveyOpen]);

  return (
    <div className="ob">
      <Aurora reduced={reduced} />

      <header className="ob-top">
        <div className="ob-logo">PyCollab</div>
        <div className="ob-top-right">
          <button className="ob-skip" onClick={surveyOpen ? () => setSurveyOpen(false) : skip} type="button">
            {surveyOpen ? "Skip question" : "Skip tour"}
          </button>
        </div>
      </header>

      <div className={`ob-progress${surveyOpen ? " is-hidden" : ""}`} aria-hidden="true">
        <motion.div className="ob-progress-fill" animate={{ width: `${(step / (TOTAL - 1)) * 100}%` }} transition={{ duration: 0.5, ease: EASE }}>
          <span className="ob-progress-sheen" />
        </motion.div>
      </div>

      <main className="ob-stage">
        <AnimatePresence mode="wait" custom={dir}>
          {surveyOpen ? (
            <SurveyPanel key="survey" firstName={firstName} onDone={() => setSurveyOpen(false)} />
          ) : (
          <motion.section
            key={step}
            className="ob-panel"
            custom={dir}
            variants={slide}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: 0.5, ease: EASE }}
          >
            <motion.div className="ob-copy" variants={copyStagger} initial="hidden" animate="show">
              {s.kicker && <motion.span className="ob-kicker" variants={copyItem}>{s.kicker}</motion.span>}
              <motion.h1 className="ob-title" variants={copyItem}>{s.title}</motion.h1>
              <motion.p className="ob-sub" variants={copyItem}>{s.sub}</motion.p>
            </motion.div>

            <motion.div
              className="ob-visual"
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ delay: 0.18, duration: 0.6, ease: EASE }}
            >
              {s.visual}
            </motion.div>
          </motion.section>
          )}
        </AnimatePresence>
      </main>

      <footer className={`ob-foot${surveyOpen ? " is-hidden" : ""}`}>
        <button
          className={`btn-ghost btn-lg${step === 0 ? " is-hidden" : ""}`}
          type="button"
          onClick={() => go(step - 1)}
          disabled={step === 0}
        >
          <FiArrowLeft size={15} /> Back
        </button>

        <div className="ob-dots">
          {steps.map((_, i) => (
            <button
              key={i}
              type="button"
              className={`ob-dot ${i === step ? "active" : ""} ${i < step ? "done" : ""}`}
              onClick={() => go(i)}
              aria-label={`Go to step ${i + 1}`}
            />
          ))}
        </div>

        <motion.button
          className="btn btn-lg"
          type="button"
          onClick={() => (isLast ? finish() : go(step + 1))}
          whileHover={{ y: -2 }}
          whileTap={{ scale: 0.98 }}
        >
          {isLast
            ? <>Create my first project <FiArrowRight size={16} /></>
            : <>{step === 0 ? "Start the tour" : "Next"} <FiArrowRight size={15} /></>}
        </motion.button>
      </footer>
    </div>
  );
}
