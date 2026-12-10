import { FiChevronLeft, FiChevronRight, FiSearch, FiX } from "react-icons/fi";
import Modal from "../../components/Modal";
import { formatNumber } from "./format";

export function AdminModal({ title, onClose, children, wide }) {
  return (
    <Modal open onClose={onClose} label={title} className={`panel modal-card admin-modal ${wide ? "wide" : ""}`}>
      <div className="admin-modal-head">
        <h2>{title}</h2>
        <button className="btn-ghost" onClick={onClose} aria-label="Close" title="Close"><FiX size={20} /></button>
      </div>
      {children}
    </Modal>
  );
}

export function SearchBox({ value, onChange, placeholder, inputRef }) {
  return (
    <div className="admin-search">
      <FiSearch />
      <input ref={inputRef} className="input" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

export function FilterChips({ options, value, onChange }) {
  return (
    <div className="admin-filter-row">
      {options.map((option) => (
        <button key={option.id} className={`admin-chip ${value === option.id ? "active" : ""}`} onClick={() => onChange(option.id)}>
          {option.label} {option.count != null && <span className="admin-chip-count">{formatNumber(option.count)}</span>}
        </button>
      ))}
    </div>
  );
}

export function Pager({ page, pageSize, total, onPage }) {
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(total, page * pageSize);
  return (
    <div className="admin-pager">
      <span className="muted">{formatNumber(first)}–{formatNumber(last)} of {formatNumber(total)}</span>
      <button className="admin-icon-btn" onClick={() => onPage(page - 1)} disabled={page <= 1} title="Previous page"><FiChevronLeft /></button>
      <button className="admin-icon-btn" onClick={() => onPage(page + 1)} disabled={last >= total} title="Next page"><FiChevronRight /></button>
    </div>
  );
}

export function downloadCsv(rows, columns, filename) {
  const escape = (value) => {
    // A leading = + - @ tab or CR would make a spreadsheet run user text as a formula.
    const text = value == null ? "" : typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const header = columns.map((c) => escape(c.label)).join(",");
  const body = rows.map((row) => columns.map((c) => escape(c.value(row))).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([`${header}\n${body}`], { type: "text/csv;charset=utf-8;" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

// Fetches every page of a paginated admin list, for exports.
export async function fetchAllPages(api, path, params) {
  const items = [];
  for (let page = 1; ; page += 1) {
    const res = await api.get(path, { params: { ...params, page, page_size: 100 } });
    items.push(...res.data.items);
    if (items.length >= res.data.total || res.data.items.length === 0) return items;
  }
}
