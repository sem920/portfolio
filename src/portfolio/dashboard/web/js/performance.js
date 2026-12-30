// Performance: returns against benchmarks, net worth, dividends, and expenses.

class PerformancePage extends Page {
  static TABS = { gains: "Performance", worth: "Worth", dividend: "Dividend", expenses: "Expenses" };
  static BENCHMARK_COLORS = ["var(--series-2)", "var(--series-3)", "var(--series-7)", "var(--series-4)", "var(--series-5)"];

  constructor(app) {
    super(app);
    this.period = { key: "ytd", from: `${this.portfolio.today.slice(0, 4)}-01-01`, to: this.portfolio.today };
    this.view = "combined";
    this.unit = "week";
    this.worthView = "combined";
    this.expenseUnit = "month";
    this.category = "all";
    this.dividend = new DividendTab(app);
    this.onBrokersChanged();
  }

  onBrokersChanged() {
    this.chosen = Store.get("benchmarks", []).filter((name) => this.portfolio.benchmarks[name]);
    this.dividend.onBrokersChanged();
  }

  render(tab) {
    this.tab = PerformancePage.TABS[tab] ? tab : "gains";
    const tabs = Ui.tabs(PerformancePage.TABS, this.tab, (key) => this.app.navigate(`performance/${key}`), "title-tabs");
    if (this.tab === "dividend") return this.dividend.render(tabs);
    this.range = this.portfolio.period(this.period);
    const set = (period) => {
      this.period = period;
      const { from, to } = this.portfolio.period(period);
      const days = this.portfolio.dayNumbers[to] - this.portfolio.dayNumbers[from];
      this.unit = days > 1000 ? "quarter" : days > 400 ? "month" : days > 45 ? "week" : "day";
      this.expenseUnit = days > 1500 ? "quarter" : days > 45 ? "month" : "day";
      this.app.redraw();
    };
    return [
      h("div", { class: "page-head" }, tabs,
        new PeriodPicker(Portfolio.PERIODS, this.period, set).render()),
      ...{ gains: () => this.renderGains(), worth: () => this.renderWorth(), expenses: () => this.renderExpenses() }[this.tab](),
    ];
  }

  // -- Performance -----------------------------------------------------------

  renderGains() {
    const { from, to } = this.range;
    const model = this.portfolio;
    const returns = model.returns(from, to);
    const beta = new RiskAnalysis(model, from, to).beta();
    const profit = model.profit(from, to);
    return [
      h("div", { class: "cards" },
        Ui.card("Performance", Ui.delta(returns.at(-1)), { hint: this.about.performance }),
        Ui.card("Profit", Format.euro(profit), { tone: Ui.tone(profit) }),
        Ui.card("Turnover", Format.percent(model.turnover(from, to)), { hint: this.about.turnover }),
        Ui.card("Beta", beta == null ? "–" : Format.number(beta), { hint: this.about.beta })),
      this.renderBenchmarkPicker(),
      h("section", { class: "card" }, ...this.renderReturnsChart(returns)),
      this.renderContributions(),
    ];
  }

  renderBenchmarkPicker() {
    const names = Object.keys(this.portfolio.benchmarks);
    const toggle = (name) => {
      const chosen = this.chosen.includes(name)
        ? this.chosen.filter((other) => other !== name)
        : [...this.chosen, name].slice(-PerformancePage.BENCHMARK_COLORS.length);
      Store.set("benchmarks", chosen);
      this.redrawWith({ chosen });
    };
    const shown = [...new Set([...names.slice(0, 3), ...this.chosen])];
    const chip = (name) => h("button", { type: "button", class: "chip", "aria-pressed": String(this.chosen.includes(name)), onclick: () => toggle(name) }, name);
    const others = Object.fromEntries([["", "More benchmarks"], ...names.filter((n) => !shown.includes(n)).map((n) => [n, n])]);
    const views = { combined: "Combined", cumulative: "Cumulative", periodic: "Periodic", ...(this.chosen.length && { difference: "Benchmark difference" }) };
    return h("div", { class: "controls" },
      shown.map(chip),
      Ui.select(others, "", (name) => name && toggle(name), "More benchmarks"),
      h("span", { class: "spacer" }),
      Ui.select(views, this.view, (view) => this.redrawWith({ view }), "Chart type"),
      Ui.select(Buckets.options, this.unit, (unit) => this.redrawWith({ unit }), "Bar size"));
  }

  renderReturnsChart(returns) {
    const { from, to } = this.range;
    const model = this.portfolio;
    let lines = [
      { name: "Your portfolio", color: "var(--series-1)", values: returns },
      ...this.chosen.map((name, n) => ({ name, color: PerformancePage.BENCHMARK_COLORS[n], values: model.benchmarkReturns(name, from, to) }))
        .filter((line) => line.values),
    ];
    const view = this.view === "difference" && !this.chosen.length ? "combined" : this.view;
    if (view === "difference") {
      lines = lines.slice(1).map((line) => ({ ...line, name: `Ahead of ${line.name}`, values: line.values.map((v, n) => returns[n] - v) }));
    }
    const items = model.buckets(from, to, this.unit).map((bucket) => ({
      from: bucket.from - from, to: bucket.to - from, label: Buckets.label(bucket.start, this.unit),
      value: model.returns(bucket.from, bucket.to).at(-1),
    }));
    const chart = new TimeChart({
      dates: model.range(from, to).map((day) => model.days[day]), zero: true,
      lines: view === "periodic" ? [] : lines,
      bars: view === "combined" || view === "periodic" ? { items } : null,
      format: (v) => Format.percent(v), axisFormat: Format.percentAxis,
    });
    return [
      view !== "periodic" && lines.length > 1 && Chart.legend(lines),
      chart.host,
      this.chosen.length > 0 && h("p", { class: "muted" }, "Each comparison invests the same deposits on the same days, in EUR. ", model.dividendNote(this.chosen)),
    ];
  }

  renderContributions() {
    const { from, to } = this.range;
    const model = this.portfolio;
    const capital = model.capital(from, to);
    const total = model.profit(from, to);
    const rows = model.positions.map((p) => p.performance(from, to)).filter((row) => row.active);
    const add = (list, key) => list.reduce((sum, item) => sum + item[key], 0);
    const accountCosts = model.costsOf(null, from, to);
    const accountDividends = model.dividendsOf(null, from, to);
    const rest = total - add(rows, "profit") + accountCosts - accountDividends;
    rows.push(
      { name: "Cash", note: "Currency differences on cash", begin: model.cash[from], end: model.cash[to], profit: rest },
      { name: "Account", note: "Broker fees, interest, other income", begin: 0, end: 0, profit: accountDividends - accountCosts });
    const share = (value, day) => (model.total[day] > 0 ? value / model.total[day] : 0);
    const extent = Math.max(...rows.map((row) => Math.abs(row.profit)));
    return new DataTable({
      id: "contributions", rows, onRow: (row) => this.app.showDetails(row.holding), sort: { key: "profit", descending: true },
      columns: [
        DataTable.security({ badges: (row) => [row.isNew && Ui.badge("New"), row.isClosed && Ui.badge("Closed")] }),
        {
          key: "weight", label: "Weight, start → end", value: (row) => share(row.end, to),
          render: (row) => `${Format.percent(share(row.begin, from))} → ${Format.percent(share(row.end, to))}`,
        },
        {
          key: "profit", label: "Contribution", value: (row) => row.profit, total: Format.euro(total),
          render: (row) => h("span", { class: "with-meter" }, Ui.diverging(row.profit, extent), Format.euro(row.profit)),
        },
        { key: "share", label: "Contribution (%)", value: (row) => row.profit / capital, render: (row) => Ui.delta(row.profit / capital), total: Ui.delta(total / capital) },
        { key: "price", label: "Price change", hint: this.about.priceChange, value: (row) => row.priceChange, render: (row) => row.priceChange == null ? "–" : Ui.delta(row.priceChange) },
      ],
      footer: `Total (${rows.length})`,
    }).element;
  }

  // -- Worth -----------------------------------------------------------------

  renderWorth() {
    const { from, to } = this.range;
    const model = this.portfolio;
    const growth = model.total[to] - model.total[from];
    const deposits = model.deposits[to] - model.deposits[from];
    const days = model.range(from, to);
    const lines = {
      worth: { name: "Worth", color: "var(--series-1)", values: days.map((day) => model.total[day]) },
      deposits: { name: "Deposited", color: "var(--series-2)", values: days.map((day) => model.deposits[day]) },
    };
    const isCombined = this.worthView === "combined";
    const shown = isCombined ? Object.values(lines) : [lines[this.worthView]];
    const gain = isCombined ? {
      name: "Worth minus deposited", color: "var(--series-3)", values: days.map((day) => model.total[day] - model.deposits[day]),
      format: (v) => Format.euro(v), axisFormat: (v) => Format.euro(v, 0),
    } : null;
    const chart = new TimeChart({
      dates: days.map((day) => model.days[day]), lines: shown, right: gain, format: (v) => Format.euro(v), axisFormat: Format.short,
    });
    const rows = model.positions.map((p) => p.performance(from, to)).filter((row) => row.begin || row.end)
      .map((row) => ({ ...row, difference: row.end - row.begin }));
    rows.push({ name: "Cash", note: "All currencies, in EUR", begin: model.cash[from], end: model.cash[to], difference: model.cash[to] - model.cash[from] });
    const extent = Math.max(...rows.map((row) => Math.abs(row.difference)));
    const euro = (key, label, total) => ({ key, label, value: (row) => row[key], render: (row) => Format.euro(row[key]), total: Format.euro(total) });
    return [
      h("div", { class: "cards three" },
        Ui.card("Value growth", Format.euro(growth), { tone: Ui.tone(growth) }),
        Ui.card(deposits < 0 ? "Withdrawn" : "Deposited", Format.euro(Math.abs(deposits))),
        Ui.card("Profit", Format.euro(growth - deposits), { tone: Ui.tone(growth - deposits), hint: this.about.profit })),
      h("div", { class: "controls" }, h("span", { class: "spacer" }),
        Ui.select({ combined: "Combined", worth: "Worth", deposits: "Deposited" }, this.worthView, (worthView) => this.redrawWith({ worthView }), "Series")),
      h("section", { class: "card" }, gain && Chart.legend([...shown, { ...gain, name: `${gain.name} (right axis)` }]), chart.host),
      new DataTable({
        id: "worth", rows, onRow: (row) => this.app.showDetails(row.holding), sort: { key: "difference", descending: true },
        columns: [
          DataTable.security({ badges: (row) => [row.isNew && Ui.badge("New"), row.isClosed && Ui.badge("Closed")] }),
          euro("begin", "Worth at start", model.total[from]), euro("end", "Worth at end", model.total[to]),
          {
            key: "difference", label: "Difference in period", value: (row) => row.difference, total: Format.euro(growth),
            render: (row) => h("span", { class: "with-meter" }, Ui.diverging(row.difference, extent), Format.euro(row.difference)),
          },
        ],
        footer: `Total (${rows.length})`,
      }).element,
    ];
  }

  // -- Expenses --------------------------------------------------------------

  // Costs and withheld tax as one list; income shows up as negative costs.
  expenses() {
    const { from, to } = this.range;
    const within = (item) => item.day > from && item.day <= to;
    return [
      ...this.portfolio.costs.filter(within).map((c) => ({ ...c, kind: c.amount < 0 ? "income" : "costs" })),
      ...this.portfolio.received.filter((d) => within(d) && d.tax)
        .map((d) => ({ day: d.day, position: d.position, category: "Dividend tax", amount: d.tax, kind: "tax" })),
    ];
  }

  renderExpenses() {
    const { from, to } = this.range;
    const model = this.portfolio;
    const all = this.expenses();
    const categories = [...new Set(all.map((e) => e.category))].sort();
    if (!categories.includes(this.category)) this.category = "all";
    const list = this.category === "all" ? all : all.filter((e) => e.category === this.category);
    const sum = (items, kind) => items.reduce((acc, e) => (e.kind === kind ? acc + e.amount : acc), 0);

    const buckets = model.buckets(from, to, this.expenseUnit);
    const position = new Map(buckets.flatMap((bucket, n) => model.range(bucket.from + 1, bucket.to).map((day) => [day, n])));
    const series = (kind, name, color) => {
      const values = buckets.map(() => 0);
      for (const e of list) if (e.kind === kind) values[position.get(e.day)] += e.amount;
      return { name, color, values };
    };
    const shown = [
      series("costs", "Costs", "var(--series-8)"), series("tax", "Dividend tax", "var(--series-4)"), series("income", "Interest and other income", "var(--series-3)"),
    ].filter((one) => one.values.some(Boolean));
    const chart = new BarChart({ labels: buckets.map((b) => Buckets.label(b.start, this.expenseUnit)), series: shown, format: (v) => Format.euro(v), axisFormat: Format.short });

    const rows = new Map();
    for (const e of list) {
      const row = rows.get(e.position) || { holding: model.positions[e.position] ?? null, name: "Account", note: "Broker fees, interest, other income", costs: 0, tax: 0 };
      row[e.kind === "tax" ? "tax" : "costs"] += e.amount;
      rows.set(e.position, row);
    }
    const net = sum(list, "costs") + sum(list, "income"), tax = sum(list, "tax");
    const euro = (key, label, total) => ({ key, label, value: (row) => row[key], render: (row) => Format.euro(row[key]), total: Format.euro(total) });
    return [
      h("div", { class: "cards" },
        Ui.card("Costs", Format.euro(sum(list, "costs"))), Ui.card("Dividend tax", Format.euro(tax)),
        Ui.card("Interest and other income", Format.euro(-sum(list, "income"))),
        Ui.card("Net total", Format.euro(net + tax), { hint: this.about.netCosts })),
      h("div", { class: "controls" }, h("span", { class: "spacer" }),
        Ui.select({ all: "All costs", ...Object.fromEntries(categories.map((c) => [c, c])) }, this.category, (category) => this.redrawWith({ category }), "Category"),
        Ui.select(Buckets.options, this.expenseUnit, (expenseUnit) => this.redrawWith({ expenseUnit }), "Bar size")),
      h("section", { class: "card" }, shown.length > 1 && Chart.legend(shown), chart.host),
      new DataTable({
        id: "expenses", rows: [...rows.values()], onRow: (row) => this.app.showDetails(row.holding), sort: { key: "costs", descending: true },
        columns: [DataTable.security(), euro("costs", "Costs, net of income", net), euro("tax", "Dividend tax", tax)],
        footer: `Total (${rows.size})`,
      }).element,
    ];
  }
}
