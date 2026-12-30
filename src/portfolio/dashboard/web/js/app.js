// Navigation, header, refresh button and start-up.

class App {
  static PAGES = {
    portfolio: ["Portfolio", PortfolioPage], performance: ["Performance", PerformancePage],
    calendar: ["Calendar", CalendarPage], actions: ["Actions", ActionsPage], analysis: ["Analysis", AnalysisPage],
  };

  constructor(data) {
    this.brokers = data.brokers;
    this.selections = data.selections;
    this.warnings = data.warnings ?? [];
    this.pages = {};
    const stored = Store.get("brokers", this.brokers).filter((broker) => this.brokers.includes(broker));
    this.chosenBrokers = stored.length ? stored : this.brokers;
    this.loadPortfolio();
    this.summaryPeriod = Store.get("summary", "ytd");
    this.theme = Store.get("theme", null);
    if (this.theme) document.documentElement.dataset.theme = this.theme;
    addEventListener("hashchange", () => { this.redraw(); scrollTo(0, 0); });
    addEventListener("click", (event) => {
      for (const menu of document.querySelectorAll("details.menu[open]")) if (!menu.contains(event.target)) menu.open = false;
    });
    this.dialog = document.getElementById("details");
    this.dialog.addEventListener("click", (event) => { if (event.target === this.dialog) this.dialog.close(); });
    this.renderTools();
    this.redraw();
  }

  loadPortfolio() {
    const key = this.brokers.filter((broker) => this.chosenBrokers.includes(broker)).join("+");
    this.portfolio = new Portfolio(this.selections[key]);
  }

  chooseBroker(broker, isChosen) {
    this.chosenBrokers = isChosen ? [...this.chosenBrokers, broker] : this.chosenBrokers.filter((other) => other !== broker);
    Store.set("brokers", this.chosenBrokers);
    this.loadPortfolio();
    for (const page of Object.values(this.pages)) page.onBrokersChanged();
    this.renderTools();
    this.redraw();
  }

  get route() {
    const [page, tab] = location.hash.slice(2).split("/");
    return App.PAGES[page] ? [page, tab] : ["portfolio"];
  }
  navigate(route) {
    location.hash = `#/${route}`;
  }

  redraw() {
    const [name, tab] = this.route;
    Tooltip.hide();
    Explanation.hide();
    this.pages[name] ??= new App.PAGES[name][1](this);
    document.getElementById("nav").replaceChildren(...Object.entries(App.PAGES).map(([key, [label]]) =>
      h("a", { href: `#/${key}`, "aria-current": key === name ? "page" : null }, label)));
    const scroll = [...document.querySelectorAll("#page .scroll")].map((el) => el.scrollLeft);
    document.getElementById("page").replaceChildren(...this.pages[name].render(tab).filter(Boolean));
    document.querySelectorAll("#page .scroll").forEach((el, n) => { el.scrollLeft = scroll[n] || 0; });
  }

  showDetails(holding) {
    this.dialog.replaceChildren(h("div", { class: "dialog-body" }, new HoldingDetails(holding).render(() => this.dialog.close())));
    this.dialog.showModal();
  }

  // -- header ----------------------------------------------------------------

  renderTools() {
    const model = this.portfolio;
    this.refreshButton = h("button", { type: "button", onclick: () => this.refresh(), title: `Prices from ${new Date(model.asOf).toLocaleString("en-GB")}` },
      "Refresh", h("small", {}, new Date(model.asOf).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })));
    document.getElementById("tools").replaceChildren(
      ...(this.brokers.length > 1 ? [this.renderBrokers()] : []), this.renderSummary(), this.refreshButton,
      h("button", { type: "button", "aria-label": "Switch between light and dark", onclick: () => this.toggleTheme() }, "Theme"));
    const outdated = Object.entries(model.statements).filter(([, end]) => model.dayNumbers[model.last] - Dates.number(end) > 14);
    document.getElementById("banner").hidden = true;
    if (this.warnings.length) {
      this.notify(this.warnings.join(" "));
    } else if (outdated.length) {
      const ends = outdated.map(([broker, end]) => `${broker} export ends on ${Format.date(end)}`).join(" and your ");
      this.notify(`Your ${ends}. Trades and dividends after that are missing; export again and press Refresh.`);
    }
  }

  // The last ticked broker cannot be switched off.
  renderBrokers() {
    return h("fieldset", { class: "brokers" }, h("legend", {}, "Brokers"), this.brokers.map((broker) => {
      const checked = this.chosenBrokers.includes(broker);
      return h("label", {}, h("input", {
        type: "checkbox", checked, disabled: checked && this.chosenBrokers.length === 1,
        onchange: (event) => this.chooseBroker(broker, event.target.checked),
      }), broker);
    }));
  }

  renderSummary(open = false) {
    const model = this.portfolio;
    const { from, to } = model.period({ key: this.summaryPeriod });
    const result = model.breakdown(from, to);
    const capital = model.capital(from, to);
    const rows = [
      ["Profit", result.profit], ["Price result", result.price], ["Currency result", result.currency], ["Dividends (net)", result.dividends],
      ["Costs", -result.costs], ["Interest and other income", result.income],
    ];
    const line = ([label, value]) => h("div", {}, h("dt", {}, label), h("dd", {}, Format.euro(value)), h("dd", {}, Ui.delta(value / capital)));
    const select = Ui.select(Portfolio.PERIODS, this.summaryPeriod, (period) => {
      this.summaryPeriod = period;
      Store.set("summary", period);
      this.summary.replaceWith(this.renderSummary(true));
    }, "Period");
    this.summary = h("details", { class: "menu summary", open },
      h("summary", {}, h("b", {}, Format.euro(model.total[model.last])), h("span", {}, `${Portfolio.PERIODS[this.summaryPeriod]} `, Ui.delta(result.profit / capital))),
      h("div", { class: "menu-body" }, h("div", { class: "summary-head" }, h("b", {}, "Performance"), select),
        h("dl", {}, rows.map(line)),
        h("p", { class: "muted" }, "Of the price and currency result"),
        h("dl", {}, line(["Realized", result.realized]), line(["Unrealized", result.unrealized]))));
    return this.summary;
  }

  toggleTheme() {
    const root = document.documentElement;
    const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = dark ? "light" : "dark";
    Store.set("theme", root.dataset.theme);
  }

  notify(message) {
    const banner = document.getElementById("banner");
    banner.replaceChildren(message, h("button", { type: "button", "aria-label": "Dismiss", onclick: () => { banner.hidden = true; } }, "✕"));
    banner.hidden = false;
  }

  // Only works when main.py is serving the page; it fetches prices from Yahoo.
  async refresh() {
    if (!location.protocol.startsWith("http")) {
      this.notify("To refresh prices, start the dashboard with “python main.py” and use the page it opens.");
      return;
    }
    this.refreshButton.disabled = true;
    this.refreshButton.textContent = "Refreshing…";
    try {
      const response = await fetch("/refresh", { method: "POST", headers: { "X-Dashboard": "1" } });
      if (!response.ok) throw new Error(await response.text() || response.statusText);
      location.reload();
    } catch (error) {
      this.renderTools();
      this.notify(error instanceof TypeError ? "The dashboard is no longer running. Start it again with “python main.py”." : `Refresh failed: ${error.message}`);
    }
  }
}

new App(JSON.parse(document.getElementById("data").textContent));
