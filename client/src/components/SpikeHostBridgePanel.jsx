const SERIES_COLORS = {
  teal: "#14b8a6",
  blue: "#3b82f6",
  red: "#ef4444",
  yellow: "#eab308",
  green: "#22c55e",
  purple: "#a855f7",
  orange: "#f97316",
  pink: "#ec4899",
  black: "#111827",
  white: "#f8fafc",
};

const seriesColor = (name) => SERIES_COLORS[String(name).toLowerCase()] || "#14b8a6";

const displayValue = (content) => {
  if (!content) return "";
  if (content.type === "next_image") return "Next image";
  if (typeof content.value === "string" || typeof content.value === "number") {
    return String(content.value);
  }
  try {
    return JSON.stringify(content.value);
  } catch {
    return String(content.value ?? "");
  }
};

const linePoints = (values, minimum, maximum) => {
  if (!values.length) return "";
  const range = maximum - minimum || 1;
  return values
    .map((value, index) => {
      const x = values.length === 1 ? 50 : (index / (values.length - 1)) * 100;
      const y = 92 - ((Number(value) - minimum) / range) * 84;
      return `${x.toFixed(2)},${Math.max(8, Math.min(92, y)).toFixed(2)}`;
    })
    .join(" ");
};

export default function SpikeHostBridgePanel({ state }) {
  const display = state?.display;
  const linegraph = state?.linegraph;
  const bargraph = state?.bargraph;
  const series = Object.entries(linegraph?.series || {});
  const bars = Object.entries(bargraph?.values || {});
  if (!display?.visible && !linegraph?.visible && !bargraph?.visible) return null;

  const numericValues = series.flatMap(([, values]) => values.map(Number).filter(Number.isFinite));
  const minimum = numericValues.length ? Math.min(...numericValues) : 0;
  const maximum = numericValues.length ? Math.max(...numericValues) : 1;
  const barMaximum = Math.max(1, ...bars.map(([, value]) => Math.abs(Number(value) || 0)));

  return (
    <section className="spike-host-panel" aria-label="SPIKE app output">
      {display?.visible && (
        <div className={`spike-host-display mode-${display.mode || "default"}`}>
          <span className="spike-host-label">Display</span>
          <output>{displayValue(display.content)}</output>
        </div>
      )}
      {linegraph?.visible && (
        <div className="spike-host-graph">
          <span className="spike-host-label">Line graph</span>
          {series.some(([, values]) => values.length) ? (
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="SPIKE line graph">
              {series.map(([name, values]) => (
                <polyline
                  key={name}
                  points={linePoints(values, minimum, maximum)}
                  fill="none"
                  stroke={seriesColor(name)}
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </svg>
          ) : <span className="spike-host-empty">No plotted values</span>}
        </div>
      )}
      {bargraph?.visible && (
        <div className="spike-host-graph spike-host-bars">
          <span className="spike-host-label">Bar graph</span>
          {bars.length ? bars.map(([name, value]) => (
            <div className="spike-host-bar-row" key={name}>
              <span>{name}</span>
              <i style={{ width: `${Math.min(100, (Math.abs(Number(value) || 0) / barMaximum) * 100)}%`, background: seriesColor(name) }} />
              <strong>{Number(value) || 0}</strong>
            </div>
          )) : <span className="spike-host-empty">No bar values</span>}
        </div>
      )}
    </section>
  );
}
