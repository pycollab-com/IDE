// Server timestamps are naive UTC; show them in the viewer's own timezone.
export const parseServerDate = (value) => {
  if (!value) return null;
  const normalized = typeof value === "string" && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(value)
    ? `${value.replace(" ", "T")}Z`
    : value;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
const dayFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
const utcDateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const isDateOnly = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
const dateTimeFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
});

export const formatDate = (value) => {
  // Report dates are UTC calendar days, not instants.
  if (isDateOnly(value)) return utcDateFormat.format(new Date(`${value}T00:00:00Z`));
  const parsed = parseServerDate(value);
  return parsed ? dateFormat.format(parsed) : "—";
};

export const formatDateTime = (value) => {
  const parsed = parseServerDate(value);
  return parsed ? dateTimeFormat.format(parsed) : "—";
};

// Chart buckets are UTC calendar days; label them as such.
export const formatDay = (isoDay) => dayFormat.format(new Date(`${isoDay}T00:00:00Z`));

// A UTC day, with the year only when it isn't this year.
export const formatShortDay = (isoDay) => (
  isoDay?.startsWith(String(new Date().getUTCFullYear())) ? formatDay(isoDay) : formatDate(isoDay)
);

export const formatRelative = (value) => {
  const parsed = parseServerDate(value);
  if (!parsed) return "Never";
  const minutes = Math.round((Date.now() - parsed.getTime()) / 60000);
  if (minutes < 2) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} d ago`;
  return formatDate(value);
};

const regionNames = (() => {
  try {
    return new Intl.DisplayNames(undefined, { type: "region" });
  } catch {
    return null;
  }
})();

export const countryFlag = (code) => (
  /^[A-Z]{2}$/.test(code || "")
    ? String.fromCodePoint(...[...code].map((c) => 127397 + c.charCodeAt(0)))
    : "🌐"
);

export const countryName = (code) => {
  if (!code || code === "??") return "Unknown";
  try {
    return regionNames?.of(code) || code;
  } catch {
    return code;
  }
};

export const countryLabel = (code) => `${countryFlag(code)} ${countryName(code)}`;

export const formatNumber = (value) => (value ?? 0).toLocaleString();

export function formatValue(value, format) {
  if (value == null || (typeof value === "number" && Number.isNaN(value))) return "—";
  switch (format) {
    case "percent":
      return `${(value * 100).toFixed(value > 0 && value < 0.1 ? 1 : 0)}%`;
    case "change":
      return `${value > 0 ? "+" : ""}${(value * 100).toFixed(0)}%`;
    case "decimal":
      return value.toLocaleString(undefined, { maximumFractionDigits: 1 });
    case "date":
      return formatDate(value);
    case "datetime":
      return formatDateTime(value);
    case "country":
      return countryLabel(value);
    default:
      return typeof value === "number" ? value.toLocaleString() : String(value);
  }
}
