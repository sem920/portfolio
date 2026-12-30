// Calendar: dividend payments, ex-dividend dates and earnings, per month or week.

class CalendarPage extends Page {
  static KINDS = {
    received: ["Dividend received", "var(--series-1)"], announced: ["Dividend announced", "var(--series-3)"], estimated: ["Dividend estimated", "var(--muted-fill)"],
    "Ex-dividend": ["Ex-dividend", "var(--series-4)"], Earnings: ["Earnings", "var(--series-7)"],
  };

  constructor(app) {
    super(app);
    this.view = Store.get("calendar", "month");
    this.hidden = new Set(Store.get("calendar.hidden", []));
    this.start = this.align(this.portfolio.today);
    this.onBrokersChanged();
  }

  onBrokersChanged() {
    this.events = [
      ...this.portfolio.dividends.map((d) => ({ date: d.date, kind: d.status, holding: d.holding, amount: d.net })),
      ...this.portfolio.events.map((e) => ({ date: e.date, kind: e.kind, holding: this.portfolio.positions[e.position] })),
    ].sort((a, b) => a.date.localeCompare(b.date));
  }

  align(iso) {
    return Buckets.start(iso, this.view);
  }

  move(steps) {
    this.start = this.view === "month" ? Dates.addMonths(this.start, steps) : Dates.addDays(this.start, steps * 7);
    this.app.redraw();
  }

  render() {
    const setView = (view) => { this.view = view; Store.set("calendar", view); this.start = this.align(this.portfolio.today); this.app.redraw(); };
    const second = Buckets.next(this.start, this.view);
    return [
      h("div", { class: "page-head" }, h("h1", {}, "Calendar"),
        h("div", { class: "period" },
          this.renderFilter(),
          h("button", { type: "button", "aria-label": "Earlier", onclick: () => this.move(-1) }, "‹"),
          h("button", { type: "button", onclick: () => { this.start = this.align(this.portfolio.today); this.app.redraw(); } }, "Today"),
          h("button", { type: "button", "aria-label": "Later", onclick: () => this.move(1) }, "›"),
          Ui.tabs({ week: "Week", month: "Month" }, this.view, setView, "segmented"))),
      h("div", { class: "agenda" }, this.renderColumn(this.start), this.renderColumn(second)),
    ];
  }

  renderFilter() {
    const toggle = (kind) => (event) => {
      if (event.target.checked) this.hidden.delete(kind); else this.hidden.add(kind);
      Store.set("calendar.hidden", [...this.hidden]);
      this.app.redraw();
    };
    return h("details", { class: "menu" }, h("summary", {}, "Events"), h("div", { class: "menu-body" },
      Object.entries(CalendarPage.KINDS).map(([kind, [label]]) => h("label", {},
        h("input", { type: "checkbox", checked: !this.hidden.has(kind), onchange: toggle(kind) }), label))));
  }

  renderColumn(start) {
    const end = Dates.addDays(Buckets.next(start, this.view), -1);
    const events = this.events.filter((e) => e.date >= start && e.date <= end && !this.hidden.has(e.kind));
    const income = events.reduce((sum, e) => sum + (e.amount || 0), 0);
    const weeks = Map.groupBy(events, (e) => Dates.monday(e.date));
    const title = this.view === "month" ? Dates.parse(start).toLocaleDateString("en-GB", { month: "long", year: "numeric" }) : `Week ${Dates.weekNumber(start)}`;
    return h("section", { class: "card" },
      h("div", { class: "agenda-head" }, h("h2", {}, title), h("span", { class: "muted" }, income ? `${Format.euro(income)} net dividend` : "")),
      weeks.size === 0 && h("p", { class: "empty" }, "No events."),
      [...weeks].map(([monday, list]) => h("div", { class: "week" },
        this.view === "month" && h("div", { class: "week-head" }, h("span", {}, `${Format.dayMonth(monday)} – ${Format.dayMonth(Dates.addDays(monday, 6))}`), h("span", {}, `Week ${Dates.weekNumber(monday)}`)),
        list.map((event, n) => this.renderEvent(event, n === 0 || list[n - 1].date !== event.date)))));
  }

  renderEvent({ date, kind, holding, amount }, showDate) {
    const [label, color] = CalendarPage.KINDS[kind];
    const day = Dates.parse(date).toLocaleDateString("en-GB", { weekday: "short", day: "numeric" });
    return h("button", { type: "button", class: `event${date === this.portfolio.today ? " today" : ""}`, onclick: () => holding && this.app.showDetails(holding) },
      h("time", { datetime: date }, showDate ? day : ""), Logo.render(holding, "Other"), h("span", { class: "event-name" }, holding?.name ?? "Other"),
      h("span", { class: "event-kind" }, h("i", { class: "swatch", style: `background:${color}` }), label), h("b", {}, amount ? Format.euro(amount) : ""));
  }
}
