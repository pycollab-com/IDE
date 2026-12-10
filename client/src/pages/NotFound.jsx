import { Link, useLocation } from "react-router-dom";
import { motion } from "framer-motion";
import { FiCode, FiHome } from "react-icons/fi";
import { getToken } from "../auth";
import usePageTitle from "../ui/usePageTitle";
import "./notFound.css";

const K = ({ children }) => <span className="nf-keyword">{children}</span>;
const S = ({ children }) => <span className="nf-string">{children}</span>;

export default function NotFound() {
  usePageTitle("Page not found");
  const { pathname } = useLocation();
  const loggedIn = Boolean(getToken());

  return (
    <div className="nf">
      <motion.section
        className="nf-panel"
        initial={{ x: -100, opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
      >
        <div className="nf-shape nf-shape-circle" aria-hidden="true" />
        <div className="nf-shape nf-shape-square" aria-hidden="true" />

        <div className="nf-copy">
          <div className="nf-code-number" aria-hidden="true">404</div>
          <h1 className="nf-title">
            Did you forget a semicolon somewhere…?
            <br />
            Oh wait — this is Python.
          </h1>
          <p className="nf-text">This page doesn't exist.</p>
          <Link to={loggedIn ? "/" : "/welcome"} className="btn btn-lg nf-button">
            <FiHome size={20} /> {loggedIn ? "Go to dashboard" : "Go to home page"}
          </Link>
        </div>
      </motion.section>

      <motion.div
        className="nf-side"
        initial={{ x: 100, opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
        aria-hidden="true"
      >
        <div className="nf-glow" />
        {/* Real Python: paste it into PyCollab and it raises the same error you hit. */}
        <pre className="nf-snippet">
          <K>class</K> PageNotFound(Exception):{"\n"}
          {"    "}status = <S>404</S>{"\n\n"}
          <K>def</K> open_page(path):{"\n"}
          {"    "}<K>raise</K> PageNotFound(path){"\n\n"}
          open_page(<S>{JSON.stringify(pathname)}</S>)
          <span className="nf-caret" />
        </pre>
        <motion.div
          className="nf-icon"
          animate={{ y: [0, -8, 0] }}
          transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
        >
          <FiCode size={32} />
        </motion.div>
      </motion.div>
    </div>
  );
}
