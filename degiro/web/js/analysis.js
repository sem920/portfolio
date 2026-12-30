// Analysis: risk figures, comparison with an index, and how holdings move together.

class AnalysisPage extends Page {
  static MONTHS = { own: "Your return", market: "Index", difference: "Difference", alpha: "Jensen's alpha" };
  static ROLLING = { volatility: "Volatility", beta: "Beta", sharpe: "Sharpe ratio" };

  constructor(app) {
    super(app);
    this.period = { key: "max", from: this.portfolio.days[0], to: this.portfolio.today };
    this.chosenIndex = Store.get("index", null);
    this.months = "own";
    this.rolling = "volatility";
  }

  get index() {
    return this.portfolio.benchmarks[this.chosenIndex] ? this.chosenIndex : this.portfolio.marketBenchmark;
  }

  render() {
    const model = this.portfolio;
    const { from, to } = model.period(this.period);
    const risk = new RiskAnalysis(model, from, to, this.index);
    const history = new RiskAnalysis(model, model.start, to, this.index);
    const holdings = new HoldingRisk(model);
    return [
      h("div", { class: "page-head" }, h("h1", {}, "Analysis"),
        new PeriodPicker(Portfolio.PERIODS, this.period, (period) => this.redrawWith({ period })).render()),
      this.renderIndexPicker(),
      this.renderFigures(risk),
      this.renderDrawdown(risk),
      this.renderMonths(),
      this.renderRolling(history, from),
      this.renderDistribution(risk),
      ...(holdings.holdings.length > 1 ? [this.renderHoldingRisk(holdings), this.renderCorrelations(holdings)] : []),
      model.notes.length > 0 && h("section", { class: "card" }, h("h2", {}, "Data notes"), h("ul", { class: "notes" }, model.notes.map((note) => h("li", {}, note)))),
    ];
  }

  renderIndexPicker() {
    const names = Object.fromEntries(Object.keys(this.portfolio.benchmarks).map((name) => [name, name]));
    const ends = [...new Set(Object.values(this.portfolio.statements))].map(Format.date);
    const choose = (chosenIndex) => { Store.set("index", chosenIndex); this.redrawWith({ chosenIndex }); };
    return h("div", { class: "controls" }, h("label", {}, "Compare with ", Ui.select(names, this.index, choose, "Compare with")),
      h("span", { class: "muted" }, "In EUR. ", this.portfolio.dividendNote([this.index]), " pp = percentage points."),
      h("span", { class: "spacer" }), h("span", { class: "muted" }, `Statements up to ${ends.join(" / ")}`));
  }

  // -- figures ---------------------------------------------------------------

  // Tiles with your figure, that of the index and the difference between them.
  renderFigures(risk) {
    const { own, market } = risk, about = this.about;
    const both = (figure) => [own[figure](), market?.[figure]()];
    const year = "per year", whole = "whole period";
    const fromYear = own.isFullYear ? year : "from one year";
    const percent = (label, hint, unit, values, isLowerBetter) => this.tile(label, hint, unit, values, true, isLowerBetter);
    const ratio = (label, hint, values) => this.tile(label, hint, null, values, false);
    const share = (v) => Format.percent(v, 0), correlation = risk.correlation(), alpha = risk.alpha();
    return h("div", { class: "cards" },
      percent("Time-weighted return", about.timeWeighted, whole, both("timeWeighted")),
      percent("APY (CAGR)", about.apy, fromYear, both("apy")),
      percent("APR", about.apr, fromYear, both("apr")),
      percent("Logarithmic return", about.logarithmic, fromYear, both("logarithmic")),
      percent("Average return", about.average, year, both("average")),
      percent("Modified Dietz", about.performance, whole, both("dietz")),
      percent("Simple return (ROI)", about.simple, whole, both("simple")),
      percent("IRR", about.irr, whole, both("irr")),
      percent("XIRR", about.xirr, fromYear, both("xirr")),
      Ui.card("Dividend return", Format.percent(this.dividendReturn(risk)), { hint: about.dividendReturn, detail: "after tax, whole period" }),
      percent("Volatility", about.volatility, year, both("volatility"), true),
      percent("Largest drawdown", about.drawdown, whole, both("deepest")),
      percent("Bad week", about.badWeek, "1 in 20 weeks", both("badWeek")),
      percent("Weeks with a gain", about.positiveWeeks, whole, both("positiveWeeks")),
      ratio("Sharpe ratio", about.sharpe, both("sharpe")),
      ratio("Sortino ratio", about.sortino, both("sortino")),
      ratio("Calmar ratio", about.calmar, both("calmar")),
      ratio("Treynor ratio", about.treynor, [risk.treynor(), risk.marketTreynor()]),
      Ui.card("Jensen's alpha", alpha == null ? "–" : Ui.delta(alpha), { hint: about.alpha, detail: year }),
      Ui.card("Beta", Format.number(risk.beta()), { hint: about.beta }),
      Ui.card("Information ratio", Format.number(risk.informationRatio()), { hint: about.informationRatio }),
      Ui.card("Tracking error", Format.percent(risk.trackingError()), { hint: about.trackingError, detail: year }),
      Ui.card("Up / down capture", `${share(risk.capture(true))} / ${share(risk.capture(false))}`, { hint: about.capture }),
      Ui.card("Correlation", Format.number(correlation), {
        hint: about.correlation, detail: Number.isFinite(correlation) && `Explains ${share(correlation ** 2)} of your movements (R²)`,
      }));
  }

  // The difference is green when yours is the better figure.
  tile(label, hint, unit, [own, market], isPercent, isLowerBetter = false) {
    const format = isPercent ? Format.percent : Format.number;
    const difference = Number.isFinite(own) && Number.isFinite(market) ? own - market : null;
    const sign = difference > 0 ? "+" : "";
    return Ui.card(label, format(own), {
      hint, detail: [
        unit && h("span", {}, unit),
        market != null && h("span", { class: "versus" }, h("span", {}, `${this.index} ${format(market)}`),
          difference != null && h("b", { class: Ui.tone(isLowerBetter ? -difference : difference) },
            isPercent ? `${sign}${Format.number(difference * 100)} pp` : `${sign}${Format.number(difference)}`)),
      ],
    });
  }

  dividendReturn({ from, to }) {
    const model = this.portfolio;
    return new CapitalMeter(model, from).rate(to, model.sum(model.received, from, to, (d) => d.net));
  }

  // -- charts ----------------------------------------------------------------

  // Heading of a card with an explanation and controls beside it.
  static titled(title, about, ...controls) {
    return h("div", { class: "page-head" }, h("h2", {}, title, about && Explanation.mark(about.title ?? title, about)), ...controls);
  }

  // Own line plus, where there is one, that of the index.
  lines(own, market) {
    return [
      { name: "Your portfolio", color: "var(--series-1)", values: own },
      ...(market ? [{ name: this.index, color: "var(--series-2)", values: market }] : []),
    ];
  }

  renderDrawdown(risk) {
    const model = this.portfolio, lines = this.lines(risk.own.drawdowns(), risk.market?.drawdowns());
    const chart = new TimeChart({
      dates: model.range(risk.from, risk.to).map((day) => model.days[day]), height: 280, zero: true, lines, format: (v) => Format.percent(v), axisFormat: Format.percentAxis,
    });
    return h("section", { class: "card" }, AnalysisPage.titled("Drawdown", this.about.drawdown), Chart.legend(lines), chart.host);
  }

  renderRolling(history, from) {
    const free = this.portfolio.riskFree;
    const [own, market] = {
      volatility: [(weeks) => Stats.volatility(weeks), (_, index) => Stats.volatility(index)],
      beta: [(weeks, index) => (index ? Stats.beta(weeks, index) : null)],
      sharpe: [(weeks) => Stats.sharpe(weeks, free), (_, index) => Stats.sharpe(index, free)],
    }[this.rolling];
    const within = (figure) => history.rolling(figure).filter(({ day }) => day >= from);
    const points = within(own);
    const lines = this.lines(points.map((p) => p.value), market && history.market ? within(market).map((p) => p.value) : null);
    const isShare = this.rolling === "volatility";
    const chart = new TimeChart({
      dates: points.map(({ day }) => this.portfolio.days[day]), lines, height: 280, zero: true,
      format: (v) => (isShare ? Format.percent(v, 1) : Format.number(v)), axisFormat: isShare ? Format.percentAxis : (v) => Format.number(v, 1),
    });
    return h("section", { class: "card" },
      AnalysisPage.titled("Rolling 12 months", { ...this.about[this.rolling], title: AnalysisPage.ROLLING[this.rolling] }, Ui.tabs(AnalysisPage.ROLLING, this.rolling, (rolling) => this.redrawWith({ rolling }), "segmented")),
      points.length > 1 && lines.some((line) => line.values.some((v) => v != null))
        ? [Chart.legend(lines), chart.host, h("p", { class: "muted" }, this.rolling === "beta" ? `Against ${this.index}. ` : "", "Every point covers the 52 weeks before it.")]
        : h("p", { class: "empty" }, "This needs more than a year of history, and a longer period than this one."));
  }

  renderDistribution(risk) {
    const own = risk.own.weeks, market = risk.market?.weeks;
    const title = AnalysisPage.titled("Weekly returns", this.about.weeklyReturns);
    if (!risk.own.isLongEnough) return h("section", { class: "card" }, title, h("p", { class: "empty" }, "This needs a longer period."));
    const all = [...own, ...(market ?? [])], low = Math.min(...all), high = Math.max(...all);
    const step = [0.0025, 0.005, 0.01, 0.02, 0.05].find((size) => (high - low) / size <= 18) ?? 0.1;
    const first = Math.floor(low / step), count = Math.floor(high / step) - first + 1;
    const shares = (weeks) => {
      const bins = Array(count).fill(0);
      for (const r of weeks) bins[Math.floor(r / step) - first] += 1 / weeks.length;
      return bins;
    };
    const edge = (n) => Format.percentAxis(+((first + n) * step).toFixed(4));
    const series = this.lines(shares(own), market && shares(market));
    const chart = new BarChart({
      labels: Array.from({ length: count }, (_, n) => `${edge(n)} to ${edge(n + 1)}`), series, height: 280,
      format: (v) => `${Format.percent(v, 1)} of weeks`, axisFormat: Format.percentAxis,
    });
    const bad = risk.own.badWeek(), worth = this.portfolio.total[risk.to];
    return h("section", { class: "card" }, title, Chart.legend(series), chart.host,
      h("p", { class: "muted" }, `Best week ${Format.percent(Math.max(...own), 1)}, worst week ${Format.percent(Math.min(...own), 1)}. `,
        bad < 0 && `In one of every 20 weeks you lost ${Format.percent(-bad, 1)} or more; on ${Format.euro(worth, 0)} that is ${Format.euro(-bad * worth, 0)}.`));
  }

  // -- months ----------------------------------------------------------------

  // Returns between two days: your own, the index's, or a comparison. Alpha takes
  // beta from the whole history, as one month has too few days to estimate it.
  monthlyFigure() {
    const model = this.portfolio, levels = model.benchmarks[this.index], free = model.riskFree;
    const beta = new RiskAnalysis(model, model.start, model.last, this.index).beta();
    const own = (from, to) => new RiskAnalysis(model, from, to).own.timeWeighted();
    const market = (from, to) => (levels?.[from] ? levels[to] / levels[from] - 1 : null);
    const compared = (figure) => (from, to) => (market(from, to) == null ? null : figure(from, to));
    return {
      own, market,
      difference: compared((from, to) => own(from, to) - market(from, to)),
      alpha: compared((from, to) => {
        const rate = (free * (model.dayNumbers[to] - model.dayNumbers[from])) / 365.25;
        return beta == null ? null : own(from, to) - rate - beta * (market(from, to) - rate);
      }),
    }[this.months];
  }

  // Calendar heat map.
  renderMonths() {
    const model = this.portfolio;
    const years = {};
    const growth = this.monthlyFigure();
    for (const { start, from, to } of model.buckets(model.start, model.last, "month")) (years[start.slice(0, 4)] ??= {})[+start.slice(5, 7)] = growth(from, to);
    const totals = Object.fromEntries(model.buckets(model.start, model.last, "year").map((b) => [b.start.slice(0, 4), growth(b.from, b.to)]));
    const extent = Math.max(...Object.values(years).flatMap((months) => Object.values(months).map(Math.abs)));
    const months = Array.from({ length: 12 }, (_, n) => n + 1);
    const cell = (value) => value == null ? h("td", {}) : h("td", {
      class: "heat", style: `--heat:${Math.round((Math.abs(value) / extent) * 55)}%;--hue:var(${value < 0 ? "--bad" : "--good"})`,
    }, Format.percent(value, 1));
    const table = h("div", { class: "table-scroll" }, h("table", { class: "compact" },
      h("thead", {}, h("tr", {}, h("th", { class: "text" }, "Year"), months.map((m) => h("th", {}, new Date(2000, m - 1).toLocaleDateString("en-GB", { month: "short" }))), h("th", {}, "Year"))),
      h("tbody", {}, Object.keys(years).sort().reverse().map((year) => h("tr", {}, h("td", { class: "text" }, year), months.map((m) => cell(years[year][m])), h("td", {}, h("b", {}, totals[year] == null ? "–" : Ui.delta(totals[year], Format.percent(totals[year], 1)))))))));
    const about = this.about;
    const explanations = { own: about.timeWeighted, market: about.indexReturn, difference: about.difference, alpha: about.monthlyAlpha };
    const notes = {
      market: `Return of ${this.index}.`,
      difference: `Your return minus that of ${this.index}.`,
      alpha: `Your return beyond what your beta against ${this.index} explains. Beta is measured over your whole history. A single month says little; look at the years.`,
    };
    return h("section", { class: "card" },
      AnalysisPage.titled("Return per month", { ...explanations[this.months], title: AnalysisPage.MONTHS[this.months] }, Ui.tabs(AnalysisPage.MONTHS, this.months, (months) => this.redrawWith({ months }), "segmented")),
      table, notes[this.months] && h("p", { class: "muted" }, notes[this.months]));
  }

  // -- holdings --------------------------------------------------------------

  renderHoldingRisk(holdings) {
    const rows = holdings.rows(), about = this.about;
    const widest = Math.max(...rows.flatMap((row) => [row.weight, row.risk]));
    const share = (key, label, hint, color) => ({
      key, label, hint, value: (row) => row[key], total: "100%",
      render: (row) => h("span", { class: "with-meter" }, Ui.meter(row[key] / widest, color), Format.percent(row[key], 1)),
    });
    const table = new DataTable({
      id: "risk", rows, onRow: (row) => this.app.showDetails(row.holding), sort: { key: "risk", descending: true }, footer: `Total (${rows.length})`,
      columns: [
        DataTable.security(),
        share("weight", "Share of worth", about.worthShare, "var(--series-1)"),
        share("risk", "Share of risk", about.riskShare, "var(--series-2)"),
        { key: "gap", label: "Difference", hint: about.riskGap, value: (row) => row.risk - row.weight, render: (row) => `${row.risk > row.weight ? "+" : ""}${Format.percent(row.risk - row.weight, 1)}` },
        { key: "volatility", label: "Volatility", value: (row) => row.volatility, render: (row) => Format.percent(row.volatility, 1) },
        { key: "correlation", label: "Correlation", hint: about.holdingCorrelation, value: (row) => row.correlation, render: (row) => Format.number(row.correlation) },
      ],
    });
    return h("section", { class: "card" }, h("h2", {}, "Risk per holding"),
      h("p", { class: "muted" }, "What you hold today, measured over the past 52 weeks in EUR, whichever period is chosen above."),
      table.element,
      holdings.leftOut.length > 0 && h("p", { class: "muted" }, `Left out, because Yahoo does not have a full year of prices: ${holdings.leftOut.map((p) => p.name).join(", ")}.`));
  }

  renderCorrelations(holdings) {
    const order = holdings.similarOrder(), name = (n) => holdings.holdings[n].ticker || holdings.holdings[n].name;
    const cell = (i, j) => {
      if (i === j) return h("td", {});
      const value = holdings.correlation(i, j);
      return h("td", {
        class: "heat", title: `${holdings.holdings[i].name} and ${holdings.holdings[j].name}`,
        style: `--heat:${Math.round(Math.abs(value) * 70)}%;--hue:var(${value < 0 ? "--series-2" : "--series-1"})`,
      }, Format.number(value, 1));
    };
    const pairs = holdings.pairs();
    const average = Stats.mean(pairs.map((pair) => pair.correlation));
    return h("section", { class: "card" }, AnalysisPage.titled("Correlation between holdings", this.about.pairCorrelation),
      h("p", { class: "muted" }, "Similar holdings stand side by side. Past 52 weeks."),
      h("div", { class: "table-scroll" }, h("table", { class: "compact correlations" },
        h("thead", {}, h("tr", {}, h("th", {}), order.map((n) => h("th", {}, h("span", {}, name(n)))))),
        h("tbody", {}, order.map((i) => h("tr", {}, h("th", { class: "text" }, name(i)), order.map((j) => cell(i, j))))))),
      h("p", { class: "muted" }, `Average ${Format.number(average)}. Most alike: ${pairs.slice(0, 3).map(({ a, b, correlation }) => `${a.name} and ${b.name} (${Format.number(correlation)})`).join("; ")}.`));
  }
}
