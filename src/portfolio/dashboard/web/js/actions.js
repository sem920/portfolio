// Actions: the searchable log of everything that happened in the account.

class ActionsPage extends Page {
  static PAGE_SIZE = 50;

  constructor(app) {
    super(app);
    this.query = "";
    this.kind = "all";
    this.from = this.to = "";
    this.limit = ActionsPage.PAGE_SIZE;
  }

  render() {
    const kinds = [...new Set(this.portfolio.actions.map((a) => a.kind))].sort();
    this.results = h("div");
    const update = (changes) => { Object.assign(this, changes, { limit: ActionsPage.PAGE_SIZE }); this.update(); };
    this.update();
    return [
      h("div", { class: "page-head" }, h("h1", {}, "Actions"),
        h("p", { class: "muted" }, `Total deposited: ${Format.euro(this.portfolio.deposits.at(-1))}`)),
      h("div", { class: "controls" },
        h("input", { type: "search", placeholder: "Search security or description", "aria-label": "Search", value: this.query, oninput: (e) => update({ query: e.target.value }) }),
        Ui.select({ all: "All actions", ...Object.fromEntries(kinds.map((k) => [k, k])) }, this.kind, (kind) => update({ kind }), "Type of action"),
        h("span", { class: "spacer" }),
        h("span", { class: "range" },
          h("input", { type: "date", "aria-label": "From", value: this.from, onchange: (e) => update({ from: e.target.value }) }), " – ",
          h("input", { type: "date", "aria-label": "To", value: this.to, onchange: (e) => update({ to: e.target.value }) }))),
      this.results,
    ];
  }

  matches() {
    const words = this.query.toLowerCase().split(/\s+/).filter(Boolean);
    return this.portfolio.actions.filter((a) => {
      if (this.kind !== "all" && a.kind !== this.kind) return false;
      if ((this.from && a.date < this.from) || (this.to && a.date > this.to)) return false;
      const holding = this.portfolio.positions[a.position];
      const text = `${holding?.name ?? ""} ${holding?.ticker ?? ""} ${holding?.isin ?? ""} ${a.kind} ${a.label} ${a.broker}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }

  update() {
    const matches = this.matches();
    const more = matches.length - this.limit;
    this.results.replaceChildren(
      h("p", { class: "muted" }, `${matches.length.toLocaleString("en-GB")} actions, net cash effect ${Format.euro(matches.reduce((sum, a) => sum + a.cash, 0))}`),
      ActionsPage.table(this.portfolio, matches.slice(0, this.limit), "actions", (holding) => this.app.showDetails(holding)).element,
      ...(more > 0 ? [h("button", { type: "button", class: "more", onclick: () => { this.limit += ActionsPage.PAGE_SIZE * 4; this.update(); } }, `Show more (${more} left)`)] : []));
  }

  static describe({ kind, label, units, price, currency }) {
    if (kind !== "Buy" && kind !== "Sell") return label;
    const trade = `${kind === "Buy" ? "Bought" : "Sold"} ${Format.units(units)} at ${Format.money(price, currency)}`;
    return label ? `${trade} (${label.toLowerCase()})` : trade;
  }

  static table(portfolio, actions, id, onHolding) {
    const rows = actions.map((a) => ({ ...a, holding: portfolio.positions[a.position] ?? null, name: a.broker, note: a.kind }));
    const inDetails = id === "details";
    return new DataTable({
      id, rows, onRow: onHolding && ((row) => onHolding(row.holding)), sort: { key: "date", descending: true },
      columns: [
        ...(inDetails ? [] : [DataTable.security()]),
        { key: "date", label: "Date", text: true, value: (row) => row.date, render: (row) => Format.date(row.date) },
        { key: "action", label: "Action", text: true, value: (row) => ActionsPage.describe(row) },
        ...(Object.keys(portfolio.statements).length > 1
          ? [{ key: "broker", label: "Broker", text: true, value: (row) => row.broker }] : []),
        { key: "cash", label: "Cash", value: (row) => row.cash, render: (row) => h("span", { class: row.cash > 0 ? "good" : "" }, Format.euro(row.cash)) },
      ],
    });
  }
}
