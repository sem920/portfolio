// The Dividend tab of Performance: received and expected payments, and projected yearly income (PADI).

class DividendTab extends Page {
  static VIEWS = { payments: "Payments", padi: "PADI" };
  static STATUS = {
    received: ["Received", "var(--series-1)"], announced: ["Announced", "var(--series-3)"], estimated: ["Estimated", "var(--muted-fill)"],
  };

  constructor(app) {
    super(app);
    this.period = { key: "recent", from: Dates.addMonths(this.portfolio.today, -12), to: Dates.addMonths(this.portfolio.today, 12) };
    this.view = "payments";
    this.unit = "month";
    this.gross = false;
    this.compare = false;
    this.security = "all";
    this.table = "income";
    this.years = "1";
    this.growthTable = "padi";
  }

  onBrokersChanged() {
    this.security = "all"; // positions are numbered per broker selection
  }

  // `tabs` are those of the Performance page, shown at the top.
  render(tabs) {
    const [controls, ...content] = this.view === "padi" ? this.renderPadi() : this.renderIncome();
    return [
      h("div", { class: "page-head" }, tabs, controls),
      Ui.tabs(DividendTab.VIEWS, this.view, (view) => this.redrawWith({ view })),
      ...content,
    ];
  }

  // -- Income ----------------------------------------------------------------

  // First and last date of the chosen period, both inclusive.
  dates() {
    const today = this.portfolio.today, { key, from, to } = this.period;
    const first = this.portfolio.received[0]?.date ?? today;
    if (/^\d{4}$/.test(key)) return [`${key}-01-01`, `${key}-12-31`];
    return {
      recent: () => [Dates.addMonths(`${today.slice(0, 7)}-01`, -6), Dates.addDays(Dates.addMonths(`${today.slice(0, 7)}-01`, 7), -1)],
      next: () => [today, Dates.addMonths(today, 12)],
      last: () => [Dates.addDays(Dates.addMonths(today, -12), 1), today],
      max: () => [first, Dates.addMonths(today, 12)],
      custom: () => [from, to],
    }[key]();
  }

  select(from, to) {
    return this.portfolio.dividends.filter((d) => d.date >= from && d.date <= to && (this.security === "all" || d.position === +this.security));
  }

  renderIncome() {
    const [from, to] = this.dates();
    const list = this.select(from, to);
    const model = this.portfolio;
    const worth = (d) => (this.gross ? d.gross : d.net);
    const sum = (items) => items.reduce((acc, d) => acc + worth(d), 0);
    const years = [...new Set(model.received.map((d) => d.date.slice(0, 4)))].sort().reverse();
    const periods = {
      recent: "Recent and upcoming", next: "Next 12 months", last: "Last 12 months",
      ...Object.fromEntries(years.map((y) => [y, y])), max: "Max", custom: "Custom",
    };
    // Object keys that look like numbers come first, so build the list by hand.
    const order = ["recent", "next", "last", ...years, "max", "custom"];
    const holdings = [...new Set(model.dividends.map((d) => d.position))].filter((p) => p != null)
      .sort((a, b) => model.positions[a].name.localeCompare(model.positions[b].name));
    const padi = model.incomeAt(-1);
    const securities = model.positions.reduce((acc, p) => acc + p.worthAt(model.last), 0);
    const basis = model.positions.reduce((acc, p) => acc + p.stateAt(model.last).basis, 0);
    const setDate = (part) => (e) => e.target.value && this.redrawWith({ period: { ...this.period, [part]: e.target.value } });
    return [
      h("div", { class: "period" },
        h("select", { "aria-label": "Period", onchange: (e) => this.redrawWith({ period: { ...this.period, key: e.target.value } }) },
          order.map((key) => h("option", { value: key, selected: key === this.period.key }, periods[key]))),
        this.period.key === "custom" && h("span", { class: "range" },
          h("input", { type: "date", "aria-label": "From", value: this.period.from, onchange: setDate("from") }), " – ",
          h("input", { type: "date", "aria-label": "To", value: this.period.to, onchange: setDate("to") }))),
      h("div", { class: "cards" },
        Ui.card("Received", Format.euro(sum(list.filter((d) => d.status === "received"))), { detail: this.gross ? "Gross" : "After tax" }),
        Ui.card("Expected", Format.euro(sum(list.filter((d) => d.status !== "received"))), { detail: this.gross ? "Gross" : "After tax", hint: this.about.expected }),
        Ui.card("Yield", Format.percent(padi / securities), { detail: "Gross, on current worth", hint: this.about.yield }),
        Ui.card("Yield on cost", Format.percent(padi / basis), { detail: "Gross, on total invested", hint: this.about.yieldOnCost })),
      h("div", { class: "controls" },
        Ui.tabs({ net: "Net", gross: "Gross" }, this.gross ? "gross" : "net", (key) => this.redrawWith({ gross: key === "gross" }), "segmented"),
        h("label", { class: "check" }, h("input", { type: "checkbox", checked: this.compare, onchange: (e) => this.redrawWith({ compare: e.target.checked }) }), "Compare with a year earlier"),
        h("select", { "aria-label": "Security", onchange: (e) => this.redrawWith({ security: e.target.value }) },
          h("option", { value: "all" }, "All securities"),
          holdings.map((p) => h("option", { value: p, selected: String(p) === this.security }, model.positions[p].name))),
        h("span", { class: "spacer" }),
        Ui.select(Buckets.options, this.unit, (unit) => this.redrawWith({ unit }), "Bar size")),
      h("section", { class: "card" }, ...this.renderPayments(list, from, to, worth)),
      Ui.tabs({ income: "Income", period: "Per period" }, this.table, (table) => this.redrawWith({ table })),
      this.table === "income" ? this.renderIncomeTable(list, worth, sum(list)) : this.renderPeriodTable(),
    ];
  }

  renderPayments(list, from, to, worth) {
    const starts = Buckets.range(from, to, this.unit);
    const place = new Map(starts.map((start, n) => [start, n]));
    const collect = (items, shift = 0) => {
      const values = starts.map(() => 0);
      for (const d of items) values[place.get(Buckets.start(shift ? Dates.addMonths(d.date, shift) : d.date, this.unit))] += worth(d);
      return values.map((v) => v || 0);
    };
    const series = Object.entries(DividendTab.STATUS).map(([status, [name, color]]) => ({
      name, color, stack: "now", values: collect(list.filter((d) => d.status === status)),
    }));
    if (this.compare) {
      const earlier = this.select(Dates.addMonths(from, -12), Dates.addMonths(to, -12))
        .filter((d) => place.has(Buckets.start(Dates.addMonths(d.date, 12), this.unit)));
      series.push({ name: "A year earlier", color: "var(--series-2)", stack: "earlier", values: collect(earlier, 12) });
    }
    const shown = series.filter((one) => one.values.some(Boolean));
    const details = (n) => {
      const items = list.filter((d) => place.get(Buckets.start(d.date, this.unit)) === n).sort((a, b) => worth(b) - worth(a));
      const rows = items.slice(0, 8).map((d) => [d.holding?.name ?? "Other", Format.euro(worth(d))]);
      return items.length > 8 ? [...rows, [`and ${items.length - 8} more`, ""]] : rows;
    };
    const chart = new BarChart({ labels: starts.map((start) => Buckets.label(start, this.unit)), series: shown, details, showTotals: true, format: (v) => Format.euro(v), axisFormat: Format.short });
    return [shown.length > 0 && Chart.legend(shown), chart.host];
  }

  renderIncomeTable(list, worth, total) {
    const groups = new Map();
    for (const d of list) {
      const row = groups.get(d.position) || { holding: d.holding, name: "Other", amount: 0, tax: 0, received: 0, expected: 0 };
      row.amount += worth(d);
      row.tax += d.tax;
      row[d.status === "received" ? "received" : "expected"]++;
      groups.set(d.position, row);
    }
    const rows = [...groups.values()].map((row) => ({ ...row, ...this.yields(row.holding) }));
    const largest = Math.max(...rows.map((row) => row.amount));
    return new DataTable({
      id: "dividends", rows, onRow: (row) => this.app.showDetails(row.holding), sort: { key: "amount", descending: true },
      columns: [
        DataTable.security(),
        { key: "payments", label: "Payments", hint: this.about.payments, value: (row) => row.received + row.expected, render: (row) => row.expected ? `${row.received} + ${row.expected}` : row.received },
        { key: "amount", label: this.gross ? "Dividends (gross)" : "Dividends (net)", value: (row) => row.amount, render: (row) => Format.euro(row.amount), total: Format.euro(total) },
        { key: "tax", label: "Tax", value: (row) => row.tax, render: (row) => Format.euro(row.tax), total: Format.euro(rows.reduce((sum, row) => sum + row.tax, 0)) },
        { key: "weight", label: "Dividend weight", value: (row) => row.amount / total, render: (row) => h("span", { class: "with-meter" }, Ui.meter(row.amount / largest), Format.percent(row.amount / total)), total: "100%" },
        { key: "yield", label: "Yield", value: (row) => row.yield, render: (row) => Format.percent(row.yield) },
        { key: "yieldOnCost", label: "Yield on cost", value: (row) => row.yieldOnCost, render: (row) => Format.percent(row.yieldOnCost) },
      ],
      footer: `Total (${rows.length})`,
    }).element;
  }

  yields(holding) {
    if (!holding?.open) return { yield: null, yieldOnCost: null };
    const { yield: current, yieldOnCost } = holding.snapshot(this.portfolio.last);
    return { yield: current, yieldOnCost };
  }

  // Years down, months across.
  renderPeriodTable() {
    const amounts = {};
    for (const d of this.portfolio.dividends) {
      if (this.security !== "all" && d.position !== +this.security) continue;
      const row = (amounts[d.date.slice(0, 4)] ??= Array(12).fill(0));
      row[+d.date.slice(5, 7) - 1] += this.gross ? d.gross : d.net;
    }
    const total = (year) => amounts[year]?.reduce((a, b) => a + b, 0);
    const months = Array.from({ length: 12 }, (_, n) => new Date(2000, n).toLocaleDateString("en-GB", { month: "short" }));
    return h("div", { class: "table-scroll" }, h("table", { class: "compact" },
      h("thead", {}, h("tr", {}, ["Year", ...months, "Total", "Growth"].map((label, n) => h("th", { class: n ? null : "text" }, label)))),
      h("tbody", {}, Object.keys(amounts).sort().reverse().map((year) => h("tr", {},
        h("td", { class: "text" }, year, +year >= +this.portfolio.today.slice(0, 4) && h("small", {}, " incl. expected")),
        amounts[year].map((v) => h("td", { class: v ? null : "muted" }, v ? Format.number(v, 0) : "–")),
        h("td", {}, h("b", {}, Format.euro(total(year), 0))),
        h("td", {}, total(year - 1) > 0 ? Ui.delta(total(year) / total(year - 1) - 1, Format.percent(total(year) / total(year - 1) - 1, 0)) : "–"))))));
  }

  // -- PADI ------------------------------------------------------------------

  renderPadi() {
    const model = this.portfolio, years = +this.years;
    const now = model.incomeAt(-1);
    const back = Math.max(0, model.months.length - 1 - years * 12);
    const isComplete = model.months.length > years * 12; // the account may be younger than the period
    const before = isComplete ? model.incomeAt(back) : null;
    const perYear = (value) => (value > 0 && now > 0 ? (now / value) ** (1 / years) - 1 : null);
    const rows = model.positions.filter((p) => p.open && (p.padi.at(-1) > 0 || p.padi[back] > 0)).map((p) => ({
      holding: p, padi: p.padi.at(-1), growth: isComplete && p.padi[back] > 0 ? (p.padi.at(-1) / p.padi[back]) ** (1 / years) - 1 : null,
      isNew: isComplete && !p.padi[back],
      dividendGrowth: p.dividendGrowth(years),
    }));
    const grown = rows.filter((row) => row.dividendGrowth != null);
    const weight = grown.reduce((sum, row) => sum + row.padi, 0);
    const growth = weight ? grown.reduce((sum, row) => sum + row.dividendGrowth * row.padi, 0) / weight : null;

    const history = model.months.slice(back);
    const future = Array.from({ length: 12 }, (_, n) => Dates.addMonths(model.today, n + 1));
    const projected = DividendTab.project(rows, 12);
    const chart = new TimeChart({
      dates: [...history, ...future], format: (v) => Format.euro(v), axisFormat: Format.short,
      lines: [
        { name: "PADI", color: "var(--series-1)", values: [...history.map((_, n) => model.incomeAt(back + n)), ...future.map(() => null)] },
        { name: "Projection", color: "var(--series-2)", dash: true, values: [...history.slice(1).map(() => null), now, ...projected] },
      ],
    });
    return [
      Ui.tabs({ 1: "1Y", 2: "2Y", 3: "3Y", 5: "5Y" }, this.years, (value) => this.redrawWith({ years: value }), "segmented"),
      h("div", { class: "cards three" },
        Ui.card("PADI", Format.euro(now), { hint: this.about.padi }),
        Ui.card("PADI growth", perYear(before) == null ? "–" : Ui.delta(perYear(before)), { hint: this.about.padiGrowth, detail: isComplete ? `was ${Format.euro(before)} ${years} year${years > 1 ? "s" : ""} ago` : "Not enough history yet" }),
        Ui.card("Dividend growth", growth == null ? "–" : Ui.delta(growth), { hint: this.about.dividendGrowth })),
      h("section", { class: "card" }, Chart.legend(chart.lines), chart.host,
        h("p", { class: "muted" }, "The projection keeps your holdings unchanged and lets each dividend grow at its 3-year pace, limited to ±15% a year.")),
      Ui.tabs({ padi: "PADI", growth: "Dividend growth" }, this.growthTable, (growthTable) => this.redrawWith({ growthTable })),
      this.growthTable === "padi" ? this.renderPadiTable(rows, now, perYear(before)) : this.renderGrowthTable(rows),
    ];
  }

  static project(rows, months) {
    return Array.from({ length: months }, (_, n) => rows.reduce((sum, { holding, padi }) => {
      const pace = Math.max(-0.15, Math.min(0.15, holding.dividendGrowth(3) ?? holding.dividendGrowth(1) ?? 0));
      return sum + padi * (1 + pace) ** ((n + 1) / 12);
    }, 0));
  }

  renderPadiTable(rows, total, growth) {
    return new DataTable({
      id: "padi", rows, onRow: (row) => this.app.showDetails(row.holding), sort: { key: "padi", descending: true },
      columns: [
        DataTable.security({ badges: (row) => [row.isNew && Ui.badge("New")] }),
        { key: "padi", label: "PADI", value: (row) => row.padi, render: (row) => Format.euro(row.padi), total: Format.euro(total) },
        { key: "weight", label: "Share", value: (row) => row.padi / total, render: (row) => Format.percent(row.padi / total), total: "100%" },
        { key: "growth", label: "PADI growth per year", value: (row) => row.growth, render: (row) => row.growth == null ? "–" : Ui.delta(row.growth), total: growth == null ? "–" : Ui.delta(growth) },
      ],
      footer: `Total (${rows.length})`,
    }).element;
  }

  renderGrowthTable(rows) {
    const growth = (years) => ({
      key: `y${years}`, label: years === 1 ? "1 year" : `${years} years`, hint: this.about.shareGrowth,
      value: (row) => row.holding.dividendGrowth(years), render: (row) => row.holding.dividendGrowth(years) == null ? "–" : Ui.delta(row.holding.dividendGrowth(years)),
    });
    return new DataTable({
      id: "growth", rows, onRow: (row) => this.app.showDetails(row.holding), sort: { key: "share", descending: true },
      columns: [
        DataTable.security(),
        { key: "share", label: "Dividend per share", hint: this.about.dividendPerShare, value: (row) => row.holding.perShare[0], render: (row) => Format.euro(row.holding.perShare[0], 3) },
        growth(1), growth(2), growth(3), growth(5),
      ],
    }).element;
  }
}
