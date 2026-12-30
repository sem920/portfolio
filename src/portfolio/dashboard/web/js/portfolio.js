// Portfolio: allocation chart, map, holdings table, time travel and closed positions.

class PortfolioPage extends Page {
  static GROUPS = ["Sector", "Industry", "Market cap", "Continent", "Country", "Currency", "Exchange", "Security type"];

  constructor(app) {
    super(app);
    this.group = Store.get("group", "Sector");
    this.selected = new Set();
    this.date = null; // null means today
  }

  onBrokersChanged() {
    this.selected.clear();
    if (this.date < this.portfolio.days[0]) this.date = null;
  }

  get groups() {
    const several = Object.keys(this.portfolio.statements).length > 1;
    return several ? [...PortfolioPage.GROUPS, "Broker"] : PortfolioPage.GROUPS;
  }

  get day() {
    return this.date ? this.portfolio.indexBefore(this.date) : this.portfolio.last;
  }

  render() {
    if (!this.groups.includes(this.group)) this.group = "Sector";
    const day = this.day;
    const rows = this.portfolio.positions.map((p) => p.snapshot(day));
    const open = rows.filter((row) => row.held);
    const closed = rows.filter((row) => !row.held && row.since);
    const cash = { name: "Cash", note: "All currencies, in EUR", worth: this.portfolio.cash[day] };
    return [
      h("div", { class: "page-head" }, h("h1", {}, "Portfolio"), this.renderTimeTravel()),
      this.renderAllocation([cash, ...open], day),
      this.renderMap(open),
      this.renderHoldings([cash, ...open], day),
      closed.length && this.renderClosed(closed),
    ];
  }

  renderTimeTravel() {
    const set = (date) => { this.date = date; this.app.redraw(); };
    return h("div", { class: "time-travel" },
      h("label", {}, "Time travel ", h("input", {
        type: "date", min: this.portfolio.days[0], max: this.portfolio.today, value: this.date || this.portfolio.today,
        onchange: (e) => set(e.target.value && e.target.value < this.portfolio.today ? e.target.value : null),
      })),
      this.date && h("button", { type: "button", onclick: () => set(null) }, "Back to today"));
  }

  // Group -> share of a row. Funds belong to several sectors.
  groupsIn({ holding }) {
    return holding ? holding.groups[this.group] : { Cash: 1 };
  }

  // Worth per group; short positions and a debt in cash are not drawn.
  groupsOf(rows) {
    const totals = new Map();
    for (const row of rows) {
      if (row.worth <= 0) continue;
      for (const [label, share] of Object.entries(this.groupsIn(row))) totals.set(label, (totals.get(label) || 0) + row.worth * share);
    }
    const entries = [...totals].sort((a, b) => b[1] - a[1]);
    return entries.map(([label, value], rank) => ({ label, value, color: Donut.color(rank, entries.length) }));
  }

  renderAllocation(rows, day) {
    const slices = this.groupsOf(rows);
    const total = slices.reduce((sum, slice) => sum + slice.value, 0);
    const choose = (group) => { this.group = group; Store.set("group", group); this.selected.clear(); this.app.redraw(); };
    const toggle = (label) => (event) => {
      if (event.target.checked) this.selected.add(label); else this.selected.delete(label);
      this.app.redraw();
    };
    return h("section", { class: "card" },
      Ui.tabs(Object.fromEntries(this.groups.map((g) => [g, g])), this.group, choose, "tabs scroll"),
      total ? h("div", { class: "allocation" },
        Donut.render(slices, Format.euro(this.portfolio.total[day], 0), "including cash"),
        h("ul", { class: "slices" }, slices.map(({ label, value, color }) => h("li", {}, h("label", {},
          h("input", { type: "checkbox", checked: this.selected.has(label), onchange: toggle(label) }),
          h("span", {}, label), h("b", {}, Format.percent(value / total)),
          Ui.meter(value / slices[0].value, color)))))) : h("p", { class: "empty" }, "Nothing held on this date."));
  }

  // Worth per exchange, at its city.
  renderMap(rows) {
    const places = new Map();
    let total = 0;
    for (const { holding, worth } of rows) {
      if (worth <= 0 || !holding.location) continue;
      const [city, latitude, longitude] = holding.location;
      const place = places.get(holding.exchange) || { name: holding.exchange, city, latitude, longitude, value: 0 };
      place.value += worth;
      total += worth;
      places.set(holding.exchange, place);
    }
    if (!places.size) return null;
    const ordered = [...places.values()].sort((a, b) => b.value - a.value).map((place) => ({ ...place, share: place.value / total }));
    this.map = new WorldMap(ordered, this.map?.view); // stays where it was zoomed to
    return h("section", { class: "card" }, h("h2", {}, "Worth by exchange"), this.map.element);
  }

  renderHoldings(all, day) {
    const rows = this.selected.size
      ? all.filter((row) => Object.keys(this.groupsIn(row)).some((label) => this.selected.has(label)))
      : all;
    const total = this.portfolio.total[day];
    const basis = all.reduce((sum, row) => sum + (row.basis || 0), 0);
    const table = new DataTable({
      id: "holdings", rows, chooser: true, onRow: (row) => this.app.showDetails(row.holding),
      sort: { key: "worth", descending: true },
      columns: this.columns(rows, total, basis),
      footer: `Total (${rows.length})`,
    });
    return h("section", {},
      this.selected.size > 0 && h("p", { class: "filter-note" }, `Showing ${[...this.selected].join(", ")} `,
        h("button", { type: "button", onclick: () => { this.selected.clear(); this.app.redraw(); } }, "Clear filter")),
      table.element);
  }

  columns(rows, total, basis) {
    const sum = (key) => rows.reduce((acc, row) => acc + (row[key] || 0), 0);
    const euro = (key, label, options = {}) => ({
      key, label, value: (row) => row[key], render: (row) => Format.euro(row[key]), total: Format.euro(sum(key)), ...options,
    });
    const percent = (key, label, options = {}) => ({ key, label, value: (row) => row[key], render: (row) => Format.percent(row[key]), ...options });
    const result = (key, label, options = {}) => euro(key, label, {
      render: (row) => h("span", { class: Ui.tone(row[key]) }, Format.euro(row[key])), ...options,
    });
    const change = (key, label, options = {}) => percent(key, label, { render: (row) => row[key] == null ? "–" : Ui.delta(row[key]), ...options });
    const text = (key, label, value) => ({ key, label, value, text: true, hidden: true });
    const bought = sum("bought");
    const weight = (row) => row.worth / total;
    const heaviest = Math.max(...rows.map(weight));
    return [
      DataTable.security(),
      euro("worth", "Worth"),
      change("change", "Day change", { hint: this.about.dayChange }),
      result("total", "Total result", { hint: this.about.totalResult }),
      change("totalShare", "Result (%)", { hint: this.about.totalShare, total: bought ? Ui.delta(sum("total") / bought) : "" }),
      {
        key: "weight", label: "Weight", value: weight, total: Format.percent(rows.reduce((acc, row) => acc + weight(row), 0)),
        render: (row) => h("span", { class: "with-meter" }, Ui.meter(weight(row) / heaviest), Format.percent(weight(row))),
      },
      { key: "original", label: "Worth in own currency", hidden: true, value: (row) => row.holding ? row.held * row.price : null, render: (row) => row.holding ? Format.money(row.held * row.price, row.holding.currency) : "–" },
      { key: "held", label: "Units", hidden: true, value: (row) => row.held, render: (row) => row.holding ? Format.units(row.held) : "–" },
      { key: "price", label: "Price", hidden: true, value: (row) => row.price, render: (row) => row.holding ? Format.money(row.price, row.holding.currency) : "–" },
      euro("basis", "Total invested", { hidden: true, hint: this.about.basis }),
      { key: "average", label: "Average price", hidden: true, value: (row) => row.holding ? row.basis / row.held : null, render: (row) => row.holding ? Format.euro(row.basis / row.held) : "–" },
      {
        key: "since", label: "Holding period", hidden: true, value: (row) => row.since && -Dates.number(row.since),
        render: (row) => row.since ? PortfolioPage.age(row.since, this.portfolio.days[this.day]) : "–",
      },
      result("unrealized", "Unrealized", { hidden: true }),
      change("unrealizedShare", "Unrealized (%)", { hidden: true, total: basis ? Ui.delta(sum("unrealized") / basis) : "" }),
      result("realized", "Realized", { hidden: true }),
      euro("dividends", "Dividends (net)", { hidden: true }),
      euro("costs", "Costs", { hidden: true }),
      { key: "basisWeight", label: "Cost basis weight", hidden: true, value: (row) => row.holding ? row.basis / basis : null, render: (row) => row.holding ? Format.percent(row.basis / basis) : "–" },
      euro("income", "Yearly dividend (PADI)", { hidden: true, hint: this.about.padi }),
      percent("yield", "Dividend yield", { hidden: true, total: Format.percent(sum("income") / total) }),
      percent("yieldOnCost", "Yield on cost", { hidden: true, total: basis ? Format.percent(sum("income") / basis) : "" }),
      { key: "beta", label: "Beta", hidden: true, hint: this.about.holdingBeta, value: (row) => row.holding?.beta, render: (row) => row.holding?.beta == null ? "–" : Format.number(row.holding.beta) },
      { key: "volatility", label: "Volatility", hidden: true, value: (row) => row.holding?.volatility, render: (row) => Format.percent(row.holding?.volatility, 1) },
      text("sector", "Sector", (row) => row.holding ? Object.keys(row.holding.groups.Sector)[0] : ""),
      text("country", "Country", (row) => row.holding ? Object.keys(row.holding.groups.Country)[0] : ""),
      text("broker", "Broker", (row) => row.holding ? Object.keys(row.holding.groups.Broker).join(", ") : ""),
      text("isin", "ISIN", (row) => row.holding?.isin ?? ""),
    ];
  }

  static age(from, to) {
    const days = Dates.number(to) - Dates.number(from);
    const years = Math.floor(days / 365.25), months = Math.floor((days % 365.25) / 30.44);
    return years ? `${years}y ${months}m` : months ? `${months}m` : `${days}d`;
  }

  renderClosed(rows) {
    const sum = (key) => rows.reduce((acc, row) => acc + row[key], 0);
    const result = (key, label) => ({
      key, label, value: (row) => row[key], render: (row) => h("span", { class: Ui.tone(row[key]) }, Format.euro(row[key])),
      total: h("span", { class: Ui.tone(sum(key)) }, Format.euro(sum(key))),
    });
    const table = new DataTable({
      id: "closed", rows, onRow: (row) => this.app.showDetails(row.holding), sort: { key: "total", descending: true },
      columns: [
        DataTable.security(), result("total", "Total result"),
        { key: "share", label: "Result (%)", value: (row) => row.totalShare, render: (row) => row.totalShare == null ? "–" : Ui.delta(row.totalShare) },
        result("realized", "Realized"),
        { key: "dividends", label: "Dividends (net)", value: (row) => row.dividends, render: (row) => Format.euro(row.dividends), total: Format.euro(sum("dividends")) },
        { key: "costs", label: "Costs", value: (row) => row.costs, render: (row) => Format.euro(row.costs), total: Format.euro(sum("costs")) },
      ],
      footer: `Total (${rows.length})`,
    });
    return h("details", { class: "closed" }, h("summary", {}, `Closed positions (${rows.length}) `, Ui.delta(sum("total"), Format.euro(sum("total")))), table.element);
  }
}

// The dialog that opens when a holding is clicked.
class HoldingDetails {
  constructor(holding) {
    this.holding = holding;
  }

  render(onClose) {
    const p = this.holding, portfolio = p.portfolio;
    const row = p.snapshot(portfolio.last);
    const facts = [
      ["Worth", Format.euro(row.worth)], ["Units", Format.units(row.held)], ["Price", Format.money(row.price, p.currency)],
      ["Total invested", Format.euro(row.basis)], ["Unrealized", Format.euro(row.unrealized)], ["Realized", Format.euro(row.realized)],
      ["Dividends (net)", Format.euro(row.dividends)], ["Costs", Format.euro(row.costs)], ["Total result", Format.euro(row.total)],
      ["Yearly dividend", Format.euro(row.income)], ["Yield / on cost", `${Format.percent(row.yield)} / ${Format.percent(row.yieldOnCost)}`],
      ["Beta / volatility", `${p.beta == null ? "–" : Format.number(p.beta)} / ${Format.percent(p.volatility, 1)}`],
    ];
    const trades = p.trades.filter((t) => t.kind !== "adjust");
    const chart = new TimeChart({
      dates: p.adjustedPrice.map((_, n) => portfolio.days[p.start + n]), height: 260,
      lines: [{ name: "Price", color: "var(--series-1)", values: p.adjustedPrice }],
      markers: trades.map((t) => ({
        index: t.day - p.start, value: p.adjustedPrice[t.day - p.start], color: t.kind === "buy" ? "var(--good)" : "var(--bad)",
        label: `${t.kind === "buy" ? "Bought" : "Sold"} ${Format.units(Math.abs(t.units))}`,
      })),
      format: (v) => Format.money(v, p.currency), axisFormat: (v) => Format.short(v),
    });
    const actions = portfolio.actions.filter((a) => a.position === p.index);
    return [
      h("div", { class: "page-head" },
        h("div", { class: "security" }, Logo.render(p), h("div", {}, h("h2", {}, p.name), h("p", { class: "muted" }, [p.ticker, p.isin, p.exchange, p.type].filter(Boolean).join(" · ")))),
        h("button", { type: "button", "aria-label": "Close", onclick: onClose }, "✕")),
      p.note && h("p", { class: "warning" }, `${p.note}. Valued at your own trade prices.`),
      chart.host,
      Chart.legend([{ name: "Bought", color: "var(--good)" }, { name: "Sold", color: "var(--bad)" }]),
      h("dl", { class: "facts" }, facts.map(([label, value]) => h("div", {}, h("dt", {}, label), h("dd", {}, value)))),
      h("h3", {}, "Actions"),
      ActionsPage.table(portfolio, actions, "details").element,
    ];
  }
}
