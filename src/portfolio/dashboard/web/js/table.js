// A sortable table with an optional column chooser. Columns can be dragged by
// their heading; the first one stays in place.

// columns: [{key, label, value(row), render(row), text, hidden, total}]
//   value   number or string used for sorting (and shown when render is absent)
//   text    left-aligned column
//   hidden  off by default, can be switched on in "Table layout"
//   total   content of the footer cell
//   hint    explanation shown when the mouse rests on the heading
class DataTable {
  constructor({ id, columns, rows, sort, footer, chooser = false, onRow }) {
    Object.assign(this, { id, columns, rows, footer, chooser, onRow });
    this.sort = Store.get(`${id}.sort`, sort);
    this.visible = new Set(chooser
      ? Store.get(`${id}.columns`, columns.filter((c) => !c.hidden).map((c) => c.key))
      : columns.map((c) => c.key));
    this.arrange(Store.get(`${id}.order`, []));
    this.element = h("div", { class: "table-block" });
    this.update();
  }

  // Puts the columns in the order of `keys`; unknown ones keep their place at the end.
  arrange(keys) {
    const rank = ({ key }) => (keys.includes(key) ? keys.indexOf(key) : keys.length);
    const [first, ...others] = this.columns;
    this.columns = [first, ...others.sort((a, b) => rank(a) - rank(b))];
  }

  update() {
    const columns = this.columns.filter((column, n) => n === 0 || this.visible.has(column.key));
    const scrolled = this.element.querySelector(".table-scroll")?.scrollLeft;
    this.element.replaceChildren(...[
      this.chooser && this.renderChooser(),
      h("div", { class: "table-scroll" }, h("table", {},
        h("thead", {}, h("tr", {}, columns.map((column) => this.renderHeader(column)))),
        h("tbody", {}, this.sorted().map((row) => h("tr", {
          class: this.onRow && row.holding ? "clickable" : null,
          onclick: this.onRow && row.holding ? () => this.onRow(row) : null,
        }, columns.map((column) => h("td", { class: column.text ? "text" : null }, column.render ? column.render(row) : column.value(row)))))),
        this.footer && h("tfoot", {}, h("tr", {}, columns.map((column, n) =>
          h("td", { class: column.text ? "text" : null }, n === 0 ? this.footer : column.total ?? ""))))),
      !this.rows.length && h("p", { class: "empty" }, "Nothing to show for this selection.")),
    ].filter(Boolean));
    if (scrolled) this.element.querySelector(".table-scroll").scrollLeft = scrolled;
  }

  sorted() {
    const column = this.columns.find((c) => c.key === this.sort?.key);
    if (!column) return this.rows;
    const direction = this.sort.descending ? -1 : 1;
    return [...this.rows].sort((a, b) => {
      const left = column.value(a), right = column.value(b);
      if (left == null || right == null) return (left == null) - (right == null);
      return direction * (typeof left === "string" ? left.localeCompare(right) : left - right);
    });
  }

  renderHeader(column) {
    const active = this.sort?.key === column.key;
    const toggle = () => {
      if (this.dragged) return; // the click that ends a drag
      this.sort = { key: column.key, descending: active ? !this.sort.descending : !column.text };
      Store.set(`${this.id}.sort`, this.sort);
      this.update();
    };
    return h("th", { class: column.text ? "text" : null, "data-key": column.key, onpointerdown: (event) => this.drag(event, column), "aria-sort": active ? (this.sort.descending ? "descending" : "ascending") : null },
      h("button", { type: "button", onclick: toggle, ...(column.hint && Explanation.onHover(column.label, column.hint, 400)) }, column.label, h("i", {}, active ? (this.sort.descending ? "↓" : "↑") : "")));
  }

  // Moves a column to where its heading is dropped. Touch keeps scrolling the table.
  drag(start, column) {
    this.dragged = false;
    Explanation.hide();
    if (column === this.columns[0] || start.button !== 0 || start.pointerType === "touch") return;
    const heading = start.currentTarget, scroller = heading.closest(".table-scroll");
    const headings = [...heading.parentElement.children];
    let target = null, isAfter = false;
    const mark = () => headings.forEach((th) => {
      th.classList.toggle("drop-before", th === target && !isAfter);
      th.classList.toggle("drop-after", th === target && isAfter);
    });
    const move = (event) => {
      if (!this.dragged && Math.abs(event.clientX - start.clientX) < 6) return;
      this.dragged = true;
      heading.classList.add("dragged");
      const { left, right } = scroller.getBoundingClientRect();
      if (event.clientX > right - 30) scroller.scrollLeft += 15;
      if (event.clientX < left + 30) scroller.scrollLeft -= 15;
      target = headings.findLast((th) => th.getBoundingClientRect().left <= event.clientX) ?? headings[0];
      const box = target.getBoundingClientRect();
      isAfter = target === headings[0] || event.clientX > box.left + box.width / 2;
      mark();
    };
    const stop = (event) => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", stop);
      removeEventListener("pointercancel", stop);
      if (event.type === "pointerup" && target && target !== heading) {
        const keys = this.columns.map(({ key }) => key).filter((key) => key !== column.key);
        keys.splice(keys.indexOf(target.dataset.key) + isAfter, 0, column.key);
        this.arrange(keys);
        Store.set(`${this.id}.order`, keys);
        this.update();
      } else {
        target = null;
        heading.classList.remove("dragged");
        mark();
      }
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", stop);
    addEventListener("pointercancel", stop);
  }

  renderChooser() {
    const toggle = (key) => (event) => {
      if (event.target.checked) this.visible.add(key); else this.visible.delete(key);
      Store.set(`${this.id}.columns`, [...this.visible]);
      this.update();
      this.element.querySelector("details").open = true;
    };
    return h("details", { class: "menu" }, h("summary", {}, "Table layout"),
      h("div", { class: "menu-body columns" }, this.columns.slice(1).map((column) => h("label", {},
        h("input", { type: "checkbox", checked: this.visible.has(column.key), onchange: toggle(column.key) }), column.label)),
        h("p", { class: "muted" }, "Drag a column heading in the table to move it.")));
  }

  // First column used by most tables: name, ticker and optional badges.
  static security({ badges = () => [] } = {}) {
    return {
      key: "name", label: "Security", text: true,
      value: (row) => row.holding?.name ?? row.name,
      render: (row) => h("span", { class: "security" },
        Logo.render(row.holding, row.name),
        h("span", {}, h("b", {}, row.holding?.name ?? row.name), h("small", {}, row.holding ? row.holding.ticker || row.holding.isin : row.note || "")),
        badges(row)),
    };
  }
}
