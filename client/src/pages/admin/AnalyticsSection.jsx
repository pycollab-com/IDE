import { useEffect, useState } from "react";
import { FiActivity, FiAlertCircle, FiBarChart2, FiList, FiRefreshCw } from "react-icons/fi";
import api from "../../api";
import { BarList, CohortGrid, ColumnChart, Funnel, Heatmap, LineChart, SeriesTable } from "./charts";
import { extractErrorDetail } from "../../utils/apiErrors";
import { formatDate, formatShortDay, formatValue } from "./format";

// How each block's data was obtained (see server/analytics_report.py).
const STATUS = {
  backfilled: {
    label: () => "Full history",
    title: "Worked out from records PyCollab already kept, back to launch. Deleted accounts and projects left no trace.",
  },
  snapshot: { label: () => "Current", title: "How things stand right now. No history of this was ever kept." },
  live: { label: () => "Live", title: "Read from the server at this moment." },
  collected: {
    label: (since) => `Since ${formatShortDay(since)}`,
    title: "Recorded from this date on. Nothing before it exists, and nothing is estimated.",
  },
};

function StatsGrid({ items }) {
  return (
    <div className="admin-stat-grid">
      {items.map((item) => (
        <div key={item.label} className="admin-stat-card">
          <span className="admin-stat-label">{item.label}</span>
          <div className="admin-stat-value">{formatValue(item.value, item.format)}</div>
          <p className="admin-stat-description">{item.description}</p>
        </div>
      ))}
    </div>
  );
}

function DataTable({ columns, rows }) {
  return (
    <div className="admin-table-wrap viz-table-scroll">
      <table className="data-table admin-table">
        <thead><tr>{columns.map((c) => <th key={c.key}>{c.label}</th>)}</tr></thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>{columns.map((c) => <td key={c.key}>{formatValue(row[c.key], c.format)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const isEmpty = (block) => {
  switch (block.kind) {
    case "bars":
    case "columns":
    case "table":
    case "cohort":
      return block.rows.length === 0;
    case "funnel":
      return block.steps.every((s) => !s.value);
    case "heatmap":
      return block.cells.flat().every((v) => !v);
    default:
      return false;
  }
};

const WIDE_KINDS = new Set(["series", "stats", "table", "cohort", "heatmap"]);

function Block({ block }) {
  const [asTable, setAsTable] = useState(false);
  const status = STATUS[block.status];
  return (
    <section className={`panel viz-block ${WIDE_KINDS.has(block.kind) ? "wide" : ""}`}>
      <header className="viz-block-head">
        <h3>{block.title}</h3>
        <div className="viz-block-meta">
          <span className={`viz-status viz-status-${block.status}`} title={status.title}>{status.label(block.since)}</span>
          {block.kind === "series" && (
            <button className="admin-icon-btn" onClick={() => setAsTable((v) => !v)}
              aria-label={asTable ? "Show as chart" : "Show as table"} title={asTable ? "Show as chart" : "Show as table"}>
              {asTable ? <FiBarChart2 /> : <FiList />}
            </button>
          )}
        </div>
      </header>
      <p className="viz-block-description">{block.description}</p>
      {isEmpty(block) ? (
        <div className="viz-empty">
          {block.status === "collected" ? `No data yet. Recording started ${formatDate(block.since)}.` : "Nothing to show yet."}
        </div>
      ) : (
        <>
          {block.kind === "stats" && <StatsGrid items={block.items} />}
          {block.kind === "series" && (asTable ? <SeriesTable series={block.series} /> : <LineChart series={block.series} />)}
          {block.kind === "bars" && <BarList rows={block.rows} format={block.format} labelKind={block.label_kind} />}
          {block.kind === "columns" && <ColumnChart rows={block.rows} />}
          {block.kind === "funnel" && <Funnel steps={block.steps} />}
          {block.kind === "table" && <DataTable columns={block.columns} rows={block.rows} />}
          {block.kind === "cohort" && <CohortGrid periods={block.periods} rows={block.rows} />}
          {block.kind === "heatmap" && <Heatmap rows={block.rows} cells={block.cells} />}
        </>
      )}
      {block.note && <p className="viz-note">{block.note}</p>}
    </section>
  );
}

export default function AnalyticsSection({ section, days, refreshKey }) {
  const [state, setState] = useState({ loading: true, report: null, error: null });
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState((prev) => ({ ...prev, loading: true, error: null }));
    api.get(`/admin/api/analytics/${section}`, { params: { days } })
      .then((res) => { if (!cancelled) setState({ loading: false, report: res.data, error: null }); })
      .catch((e) => { if (!cancelled) setState({ loading: false, report: null, error: extractErrorDetail(e, "Failed to load analytics") }); });
    return () => { cancelled = true; };
  }, [section, days, refreshKey, retry]);

  if (state.error) {
    return (
      <div className="panel admin-empty">
        <FiAlertCircle /> {state.error}
        <button className="btn-secondary" onClick={() => setRetry((n) => n + 1)}><FiRefreshCw /> Retry</button>
      </div>
    );
  }
  if (!state.report) {
    return <div className="panel admin-empty"><FiActivity className="spin" /> Loading…</div>;
  }
  return (
    <div className={`viz-section ${state.loading ? "is-loading" : ""}`}>
      {state.report.blocks.map((block) => <Block key={block.title} block={block} />)}
    </div>
  );
}
