import { useEffect, useMemo, useRef, useState } from "react";
import { countryLabel, formatDay, formatValue } from "./format";

// Validated categorical slots for the dark surface (see admin.css --viz-*).
const SERIES_COLORS = ["var(--viz-1)", "var(--viz-2)", "var(--viz-3)"];
const LINE_HEIGHT = 200;
const PAD = { top: 12, right: 14, bottom: 26, left: 44 };

function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

const niceMax = (value) => {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 2.5, 5, 10].map((step) => step * magnitude).find((candidate) => candidate >= value);
};

const rowLabel = (row, labelKind) => (labelKind === "country" ? countryLabel(row.key) : row.label);

export function Legend({ series }) {
  if (series.length < 2) return null;
  return (
    <div className="viz-legend">
      {series.map((s, i) => (
        <span key={s.name} className="viz-legend-item">
          <span className="viz-swatch" style={{ background: SERIES_COLORS[i] }} />
          {s.name}
        </span>
      ))}
    </div>
  );
}

export function LineChart({ series }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState(null);
  const dates = useMemo(
    () => [...new Set(series.flatMap((s) => s.points.map((p) => p[0])))].sort(),
    [series],
  );
  const lookup = useMemo(() => series.map((s) => new Map(s.points)), [series]);
  const values = series.flatMap((s) => s.points.map((p) => p[1]));
  // Net figures can go negative; the scale then spans below zero instead of clipping.
  const lowest = Math.min(0, ...values);
  const highest = Math.max(0, ...values);
  const lo = lowest < 0 ? -niceMax(-lowest) : 0;
  const hi = highest > 0 || lo === 0 ? niceMax(highest) : 0;
  const ticks = lo < 0 ? [...new Set([lo, 0, hi])] : [0, hi / 2, hi];
  const innerW = Math.max(width - PAD.left - PAD.right, 1);
  const innerH = LINE_HEIGHT - PAD.top - PAD.bottom;
  const x = (i) => PAD.left + (dates.length <= 1 ? innerW / 2 : (i * innerW) / (dates.length - 1));
  const y = (v) => PAD.top + innerH - ((v - lo) / (hi - lo)) * innerH;

  const onMove = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - rect.left - PAD.left;
    const index = dates.length <= 1 ? 0 : Math.round((px / innerW) * (dates.length - 1));
    setHover(Math.min(dates.length - 1, Math.max(0, index)));
  };

  const xLabels = dates.length <= 1 ? [0] : [0, Math.floor((dates.length - 1) / 2), dates.length - 1];

  return (
    <div className="viz-line" ref={ref}>
      <Legend series={series} />
      {width > 0 && (
        <svg width={width} height={LINE_HEIGHT} role="img" aria-label={series.map((s) => s.name).join(", ")}>
          {ticks.map((t) => (
            <g key={t}>
              <line className={`viz-grid-line ${t === 0 && lo < 0 ? "zero" : ""}`} x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} />
              <text className="viz-axis-label" x={PAD.left - 8} y={y(t)} textAnchor="end" dominantBaseline="middle">
                {formatValue(t, "decimal")}
              </text>
            </g>
          ))}
          {[...new Set(xLabels)].map((i, n, all) => (
            <text key={i} className="viz-axis-label" x={x(i)} y={LINE_HEIGHT - 6}
              textAnchor={all.length === 1 ? "middle" : n === 0 ? "start" : n === all.length - 1 ? "end" : "middle"}>
              {formatDay(dates[i])}
            </text>
          ))}
          {series.map((s, si) => (
            dates.length === 1
              ? <circle key={s.name} cx={x(0)} cy={y(lookup[si].get(dates[0]) ?? 0)} r={4} fill={SERIES_COLORS[si]} />
              : (
                <path key={s.name} className="viz-path" stroke={SERIES_COLORS[si]}
                  d={dates.map((d, i) => `${i ? "L" : "M"}${x(i)},${y(lookup[si].get(d) ?? 0)}`).join("")} />
              )
          ))}
          {hover != null && (
            <g>
              <line className="viz-crosshair" x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + innerH} />
              {series.map((s, si) => (
                <circle key={s.name} className="viz-dot" cx={x(hover)} cy={y(lookup[si].get(dates[hover]) ?? 0)} r={4.5} fill={SERIES_COLORS[si]} />
              ))}
            </g>
          )}
          <rect x={PAD.left} y={0} width={innerW} height={LINE_HEIGHT} fill="transparent"
            onPointerMove={onMove} onPointerLeave={() => setHover(null)} />
        </svg>
      )}
      {hover != null && width > 0 && (
        <div className="viz-tooltip" style={{ left: Math.min(Math.max(x(hover), 80), width - 80), top: 0 }}>
          <div className="viz-tooltip-title">{formatDay(dates[hover])}</div>
          {series.map((s, si) => (
            <div key={s.name} className="viz-tooltip-row">
              <span className="viz-swatch" style={{ background: SERIES_COLORS[si] }} />
              <span>{s.name}</span>
              <b>{formatValue(lookup[si].get(dates[hover]) ?? 0)}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function SeriesTable({ series }) {
  const dates = [...new Set(series.flatMap((s) => s.points.map((p) => p[0])))].sort().reverse();
  const lookup = series.map((s) => new Map(s.points));
  return (
    <div className="admin-table-wrap viz-table-scroll">
      <table className="data-table admin-table">
        <thead><tr><th>Date</th>{series.map((s) => <th key={s.name}>{s.name}</th>)}</tr></thead>
        <tbody>
          {dates.map((d) => (
            <tr key={d}><td>{formatDay(d)}</td>{lookup.map((m, i) => <td key={series[i].name}>{formatValue(m.get(d) ?? 0)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function BarList({ rows, format, labelKind }) {
  const isShare = format === "percent";
  const total = rows.reduce((sum, r) => sum + r.value, 0);
  const max = isShare ? 1 : Math.max(...rows.map((r) => r.value), 1);
  return (
    <div className="viz-bars">
      {rows.map((row) => (
        <div key={`${row.key}-${row.label}`} className="viz-bar-row" title={`${rowLabel(row, labelKind)}: ${formatValue(row.value, format)}`}>
          <span className="viz-bar-label">{rowLabel(row, labelKind)}</span>
          <span className="viz-bar-track"><span className="viz-bar-fill" style={{ width: `${(row.value / max) * 100}%`, minWidth: row.value ? undefined : 0 }} /></span>
          <span className="viz-bar-value">
            {formatValue(row.value, format)}
            {!isShare && total > 0 && <span className="muted"> · {formatValue(row.value / total, "percent")}</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

export function Funnel({ steps }) {
  const top = steps[0]?.value || 0;
  return (
    <div className="viz-bars">
      {steps.map((step, i) => (
        <div key={step.label} className="viz-bar-row">
          <span className="viz-bar-label">{step.label}</span>
          <span className="viz-bar-track"><span className="viz-bar-fill" style={{ width: `${top ? (step.value / top) * 100 : 0}%` }} /></span>
          <span className="viz-bar-value">
            {formatValue(step.value)}
            {i > 0 && <span className="muted"> · {formatValue(steps[i - 1].value ? step.value / steps[i - 1].value : null, "percent")} of previous</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

const shade = (fraction) => `color-mix(in srgb, var(--viz-1) ${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%, transparent)`;

export function Heatmap({ rows, cells }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(1, ...cells.flat());
  return (
    <div className="viz-heatmap">
      <div className="viz-heatmap-grid">
        <span />
        {Array.from({ length: 24 }, (_, h) => <span key={h} className="viz-axis-label viz-heatmap-hour">{h % 3 === 0 ? h : ""}</span>)}
        {rows.map((day, d) => [
          <span key={day} className="viz-axis-label">{day}</span>,
          ...cells[d].map((value, h) => (
            <span key={`${day}-${h}`} className="viz-heatmap-cell" style={{ background: shade(value / max) }}
              onPointerEnter={() => setHover({ day, h, value })} onPointerLeave={() => setHover(null)} />
          )),
        ])}
      </div>
      <div className="viz-heatmap-readout muted">
        {hover ? `${hover.day} ${String(hover.h).padStart(2, "0")}:00 — ${formatValue(hover.value)} active user-hours` : "Hover a cell for its count. Darker means more active."}
      </div>
    </div>
  );
}

export function CohortGrid({ periods, rows }) {
  return (
    <div className="admin-table-wrap">
      <table className="data-table admin-table viz-cohort">
        <thead><tr><th>Signup week</th><th>Users</th>{periods.map((p) => <th key={p}>{p}</th>)}</tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.cohort}>
              <td>{formatDay(row.cohort)}</td>
              <td>{formatValue(row.size)}</td>
              {row.cells.map((cell, i) => (
                <td key={periods[i]} style={cell == null ? undefined : { background: shade(cell * 0.75) }}>
                  {cell == null ? "" : formatValue(cell, "percent")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Ordered categories (hours, weekdays) read best as columns; labels thin out when crowded.
export function ColumnChart({ rows }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(1, ...rows.map((r) => r.value));
  const labelEvery = Math.ceil(rows.length / 8);
  return (
    <div className="viz-columns">
      <div className="viz-columns-plot" style={{ gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))` }}>
        {rows.map((row) => (
          <div key={row.key} className="viz-column" onPointerEnter={() => setHover(row)} onPointerLeave={() => setHover(null)}
            title={`${row.label}: ${formatValue(row.value)}`}>
            <span className="viz-column-bar" style={{ height: `${(row.value / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <div className="viz-columns-axis" style={{ gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))` }}>
        {rows.map((row, i) => <span key={row.key} className="viz-axis-label">{i % labelEvery === 0 ? row.label : ""}</span>)}
      </div>
      <div className="viz-heatmap-readout muted">
        {hover ? `${hover.label}: ${formatValue(hover.value)}` : "Hover a column for its count."}
      </div>
    </div>
  );
}
