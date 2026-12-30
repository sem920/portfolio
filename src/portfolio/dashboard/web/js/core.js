// Formatting, DOM and storage helpers used by every page.

const Format = {
  number: (v, digits = 2) => !Number.isFinite(v) ? "–" : (Object.is(Math.round(v * 10 ** digits), -0) ? 0 : v)
    .toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits }).replace("-", "−"),
  euro: (v, digits = 2) => v == null ? "–" : `${v < 0 && Math.abs(v) >= 0.5 * 10 ** -digits ? "−" : ""}€ ${Format.number(Math.abs(v), digits)}`,
  percent: (v, digits = 2) => !Number.isFinite(v) ? "–" : `${Format.number(v * 100, digits)}%`,
  // For axis labels: a decimal only where rounding would mislead.
  percentAxis: (v) => Format.percent(v, Math.abs(v * 100 - Math.round(v * 100)) > 1e-6 ? 1 : 0),
  units: (v) => v.toLocaleString("en-GB", { maximumFractionDigits: 4 }),
  money: (v, currency) => currency === "EUR" ? Format.euro(v) : `${currency} ${Format.number(v)}`,
  short: (v) => {
    const size = Math.abs(v);
    if (size >= 1e6) return `${Format.number(v / 1e6, 1)}M`;
    if (size >= 1e4) return `${Format.number(v / 1e3, 0)}K`;
    if (size >= 1e3) return `${Format.number(v / 1e3, 1)}K`;
    return Format.number(v, size < 10 && v % 1 ? 1 : 0);
  },
  date: (iso) => new Date(`${iso}T00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
  dayMonth: (iso) => new Date(`${iso}T00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" }),
  month: (iso) => new Date(`${iso.slice(0, 7)}-01T00:00`).toLocaleDateString("en-GB", { month: "short", year: "numeric" }),
};

const Dates = {
  iso: (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
  parse: (iso) => new Date(`${iso}T00:00`),
  number: (iso) => Math.round(Date.parse(`${iso}T00:00Z`) / 864e5),
  addDays: (iso, n) => { const d = Dates.parse(iso); d.setDate(d.getDate() + n); return Dates.iso(d); },
  addMonths: (iso, n) => {
    const d = Dates.parse(iso);
    const day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + n);
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    return Dates.iso(d);
  },
  monday: (iso) => Dates.addDays(iso, -((Dates.parse(iso).getDay() + 6) % 7)),
  weekNumber: (iso) => {
    const thursday = Dates.addDays(Dates.monday(iso), 3);
    return Math.ceil((Dates.number(thursday) - Dates.number(`${thursday.slice(0, 4)}-01-01`) + 1) / 7);
  },
};

// Groups dates into days, weeks, months, quarters or years.
const Buckets = {
  options: { day: "By day", week: "By week", month: "By month", quarter: "By quarter", year: "By year" },
  start: (iso, unit) => {
    if (unit === "day") return iso;
    if (unit === "week") return Dates.monday(iso);
    if (unit === "month") return `${iso.slice(0, 7)}-01`;
    if (unit === "year") return `${iso.slice(0, 4)}-01-01`;
    return `${iso.slice(0, 4)}-${String(Math.floor((+iso.slice(5, 7) - 1) / 3) * 3 + 1).padStart(2, "0")}-01`;
  },
  next: (start, unit) => unit === "day" ? Dates.addDays(start, 1)
    : unit === "week" ? Dates.addDays(start, 7)
    : Dates.addMonths(start, { month: 1, quarter: 3, year: 12 }[unit]),
  range: (from, to, unit) => {
    const starts = [];
    for (let s = Buckets.start(from, unit); s <= to; s = Buckets.next(s, unit)) starts.push(s);
    return starts;
  },
  label: (start, unit) => unit === "year" ? start.slice(0, 4)
    : unit === "quarter" ? `Q${Math.ceil(+start.slice(5, 7) / 3)} ${start.slice(0, 4)}`
    : unit === "month" ? Format.month(start)
    : unit === "week" ? `Week ${Dates.weekNumber(start)}, ${Format.date(start)}`
    : Format.date(start),
};

// Remembers display choices; silently does nothing where storage is blocked.
const Store = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem(`portfolio.${key}`)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(`portfolio.${key}`, JSON.stringify(value)); } catch { /* not available */ }
  },
};

function create(node, attributes, children) {
  for (const [key, value] of Object.entries(attributes || {})) {
    if (value == null || value === false) continue;
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key === "value" || key === "checked" || key === "selected") node[key] = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return node;
}
// h("div", {class: "x"}, "text") builds an element; text is never parsed as HTML.
const h = (tag, attributes, ...children) => create(document.createElement(tag), attributes, children);
const s = (tag, attributes, ...children) => create(document.createElementNS("http://www.w3.org/2000/svg", tag), attributes, children);

const Tooltip = {
  show(event, title, rows) {
    const box = document.getElementById("tooltip");
    box.replaceChildren(
      h("strong", {}, title),
      ...rows.map(([label, value, color]) => h("div", { class: "tooltip-row" },
        color && h("i", { class: "swatch", style: `background:${color}` }), h("span", {}, label), h("b", {}, value))),
    );
    box.hidden = false;
    const x = event.clientX + 14 + box.offsetWidth > innerWidth ? event.clientX - box.offsetWidth - 14 : event.clientX + 14;
    box.style.left = `${Math.max(4, x)}px`;
    box.style.top = `${Math.max(4, Math.min(innerHeight - box.offsetHeight - 4, event.clientY - box.offsetHeight / 2))}px`;
  },
  hide() { document.getElementById("tooltip").hidden = true; },
};

// Company and fund logos by ISIN. Elbstream offers them for free when shown
// straight from its server, with the link at the bottom of index.html.
const Logo = {
  URL: "https://api.elbstream.com/logos/isin/",
  missing: new Set(), // not asked for again
  // The first letters of the name, covered by the logo once that has loaded.
  render(holding, name) {
    const isListed = holding && !["Option", "Warrant"].includes(holding.type) && !Logo.missing.has(holding.isin);
    const letters = holding?.ticker || holding?.name || name;
    const box = h("span", { class: "avatar", "aria-hidden": "true" }, letters.slice(0, 2));
    if (isListed) {
      const image = h("img", {
        src: Logo.URL + encodeURIComponent(holding.isin), alt: "", loading: "lazy", draggable: "false",
        onload: () => box.classList.add("has-logo"), onerror: () => { Logo.missing.add(holding.isin); image.remove(); },
      });
      box.append(image);
    }
    return box;
  },
};

// Small building blocks shared by the pages.
const Ui = {
  tabs: (options, active, onSelect, className = "tabs") => h("div", { class: className, role: "group" },
    Object.entries(options).map(([key, label]) =>
      h("button", { type: "button", "aria-pressed": String(key === active), onclick: () => onSelect(key) }, label))),
  select: (options, active, onChange, label) => h("select", { "aria-label": label, onchange: (e) => onChange(e.target.value) },
    Object.entries(options).map(([key, text]) => h("option", { value: key, selected: key === active }, text))),
  card: (label, value, { tone, hint, detail } = {}) => h("div", { class: "card stat" },
    h("span", { class: "stat-label" }, label, hint && Explanation.mark(label, hint)),
    h("span", { class: `stat-value ${tone || ""}` }, value),
    detail && h("span", { class: "stat-detail" }, detail)),
  delta: (value, text = Format.percent(value)) => h("span", { class: Ui.tone(value) },
    Math.abs(value) < 5e-5 ? "" : value > 0 ? "▲ " : "▼ ", text),
  tone: (value) => value == null || Math.abs(value) < 5e-5 ? "" : value > 0 ? "good" : "bad",
  meter: (share, color = "var(--ink-2)") => h("span", { class: "meter" },
    h("i", { style: `width:${Math.max(0, Math.min(1, share)) * 100}%;background:${color}` })),
  // Grows left (red) or right (green) from the centre line.
  diverging: (value, extent) => h("span", { class: "diverging" },
    h("i", { class: value < 0 ? "neg" : "pos", style: `width:${extent ? Math.abs(value) / extent * 50 : 0}%` })),
  badge: (text) => h("span", { class: "badge" }, text),
};

// Period buttons plus a custom date range; calls back with {key, from, to}.
class PeriodPicker {
  constructor(options, active, onChange) {
    this.options = options;
    this.active = active;
    this.onChange = onChange;
  }
  render() {
    const custom = this.active.key === "custom";
    const change = (part) => (e) => { if (e.target.value) this.onChange({ ...this.active, key: "custom", [part]: e.target.value }); };
    return h("div", { class: "period" },
      Ui.tabs({ ...this.options, custom: "Custom" }, this.active.key, (key) => this.onChange({ ...this.active, key }), "segmented"),
      custom && h("span", { class: "range" },
        h("input", { type: "date", "aria-label": "From", value: this.active.from, onchange: change("from") }), " – ",
        h("input", { type: "date", "aria-label": "To", value: this.active.to, onchange: change("to") })));
  }
}
