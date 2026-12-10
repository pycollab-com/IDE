import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { motion } from "framer-motion";
import { FiAlertCircle } from "react-icons/fi";
import api from "../api";
import { toProjectPath } from "../projects/projectPaths";
import { extractErrorDetail } from "../utils/apiErrors";
import usePageTitle from "../ui/usePageTitle";

export default function ShareJoin({ user }) {
  const { code } = useParams();
  const normalizedCode = (code || "").trim().toLowerCase();
  const isValidCode = /^[0-9a-z]{6}$/.test(normalizedCode);
  const navigate = useNavigate();
  const [error, setError] = useState("");
  usePageTitle("Join project");

  // Depend on the id, not the object: App replaces `user` after re-checking the
  // session, and re-running would join twice.
  const userId = user?.id;
  useEffect(() => {
    if (!userId) {
      navigate(`/login?redirect=${encodeURIComponent(`/share/${normalizedCode}`)}`, { replace: true });
      return;
    }

    let cancelled = false;
    const join = async () => {
      if (!isValidCode) {
        if (!cancelled) {
          setError("Share codes are 6 letters or numbers. Check the link and try again.");
        }
        return;
      }
      try {
        const res = await api.post(`/projects/access/${normalizedCode}`);
        if (!cancelled) {
          navigate(toProjectPath(res.data), { replace: true });
        }
      } catch (err) {
        if (!cancelled) {
          setError(extractErrorDetail(err, "This share code doesn't work. It may have been reset by the project owner."));
        }
      }
    };

    join();
    return () => { cancelled = true; };
  }, [userId, normalizedCode, isValidCode, navigate]);

  return (
    <div className="status-page">
      <motion.section className="panel status-card" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
        {error ? (
          <>
            <div className="status-card-icon status-card-icon-danger">
              <FiAlertCircle size={24} />
            </div>
            <h1 className="status-card-title">Couldn't join project</h1>
            <p className="status-card-text">{error}</p>
            <div className="status-card-actions">
              <button className="btn" onClick={() => navigate("/")}>
                Go to dashboard
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="spinner" aria-hidden="true" />
            <h1 className="status-card-title">Joining project…</h1>
          </>
        )}
      </motion.section>
    </div>
  );
}
