// SVG charts. Each one redraws itself when its container changes width.

class Chart {
  constructor(height = 340) {
    this.height = height;
    this.margin = { top: 14, right: 12, bottom: 30, left: 56 };
    this.host = h("div", { class: "chart" });
    new ResizeObserver(([entry]) => {
      const width = Math.round(entry.contentRect.width);
      if (width && width !== this.width) { this.width = width; this.redraw(); }
    }).observe(this.host);
  }

  redraw() {
    this.svg = s("svg", { width: this.width, height: this.height, role: "img", "aria-label": this.label || "Chart" });
    this.draw();
    this.host.replaceChildren(this.svg);
  }

  get plot() {
    const { top, right, bottom, left } = this.margin;
    return { left, top, width: this.width - left - right, height: this.height - top - bottom };
  }

  static ticks(low, high, count = 5) {
    const rough = (high - low) / count || 1;
    const power = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((candidate) => candidate >= rough);
    const ticks = [];
    for (let v = Math.ceil(low / step - 1e-9) * step; v <= high + step * 1e-9; v += step) ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
    return ticks;
  }

  // Lowest and highest value of an axis, with some room around them.
  static extent(values, includeZero) {
    let low = Math.min(...values), high = Math.max(...values);
    if (includeZero) { low = Math.min(low, 0); high = Math.max(high, 0); }
    const padding = (high - low || Math.abs(high) || 1) * 0.06;
    if (!includeZero || low < 0) low -= padding;
    if (!includeZero || high > 0 || high === low) high += padding;
    return [low, high];
  }

  scale([low, high]) {
    const { top, height } = this.plot;
    return (v) => top + height - ((v - low) / (high - low)) * height;
  }

  // Sets the value scale and draws the horizontal grid.
  valueAxis([low, high], format) {
    const { left, width } = this.plot;
    this.y = this.scale([low, high]);
    for (const tick of Chart.ticks(low, high)) {
      this.svg.append(
        s("line", { x1: left, x2: left + width, y1: this.y(tick), y2: this.y(tick), class: tick === 0 ? "axis" : "grid" }),
        s("text", { x: left - 8, y: this.y(tick) + 4, class: "tick", "text-anchor": "end" }, format(tick)));
    }
  }

  categoryLabels(labels, position) {
    const { left, top, width, height } = this.plot;
    const step = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(width / 92))));
    labels.forEach((label, n) => {
      if (n % step) return;
      const x = position(n);
      const anchor = x < left + 30 ? "start" : x > left + width - 30 ? "end" : "middle";
      this.svg.append(s("text", { x, y: top + height + 20, class: "tick", "text-anchor": anchor }, label));
    });
  }

  empty(message) {
    this.svg.append(s("text", { x: this.width / 2, y: this.height / 2, class: "tick", "text-anchor": "middle" }, message));
  }

  static legend(items) {
    return h("div", { class: "legend" }, items.map(({ name, color, dash }) =>
      h("span", {}, h("i", { class: dash ? "swatch dashed" : "swatch", style: dash ? `border-color:${color}` : `background:${color}` }), name)));
  }
}

// Lines over dates, optionally with bars behind them that share the scale.
// lines: [{name, color, values, dash, fill}], bars: {name, items: [{from, to, value, label}]},
// markers: [{index, value, color, label}],
// right: {name, color, values, format, axisFormat}, a line with its own scale on the right
class TimeChart extends Chart {
  constructor({ dates, lines, bars, markers = [], right, format, axisFormat = format, zero = false, height }) {
    super(height);
    Object.assign(this, { dates, lines, bars, markers, right, format, axisFormat, zero });
    if (right) this.margin = { ...this.margin, right: 72 };
  }

  // Draws the right axis. When both scales contain zero, it is put at the same
  // height by giving each the same share below zero; returns the left extent.
  rightAxis(leftExtent) {
    const values = this.right.values;
    let extents = [leftExtent, Chart.extent(values, Math.min(...values) <= 0 && Math.max(...values) >= 0)];
    if (extents.every(([low, high]) => low <= 0 && high >= 0)) {
      const below = Math.min(0.85, Math.max(...extents.map(([low, high]) => -low / (high - low))));
      extents = extents.map(([low, high]) => {
        const size = Math.max(high / (1 - below), below ? -low / below : 0);
        return [-below * size, (1 - below) * size];
      });
    }
    this.yRight = this.scale(extents[1]);
    const { left, width } = this.plot;
    for (const tick of Chart.ticks(...extents[1])) {
      this.svg.append(s("text", { x: left + width + 8, y: this.yRight(tick) + 4, class: "tick" }, this.right.axisFormat(tick)));
    }
    return extents[0];
  }

  draw() {
    const values = [
      ...this.lines.flatMap((line) => line.values.filter((v) => v != null)),
      ...(this.bars?.items.map((bar) => bar.value) || []),
    ];
    if (!values.length) return this.empty("Nothing to show for this period");
    let extent = Chart.extent(values, this.zero || Boolean(this.bars));
    if (this.right) extent = this.rightAxis(extent);
    this.valueAxis(extent, this.axisFormat);
    const { left, width, top, height } = this.plot;
    const x = (n) => left + (this.dates.length > 1 ? (n / (this.dates.length - 1)) * width : width / 2);
    const longSpan = Dates.number(this.dates[this.dates.length - 1]) - Dates.number(this.dates[0]) > 400;
    this.categoryLabels(this.dates.map(longSpan ? Format.month : Format.dayMonth), x);

    for (const bar of this.bars?.items || []) {
      const gap = Math.min(2, (x(bar.to) - x(bar.from)) / 4);
      this.svg.append(BarShape.path(x(bar.from) + gap / 2, Math.max(1, x(bar.to) - x(bar.from) - gap),
        this.y(0), this.y(bar.value), bar.value < 0 ? "bar-neg" : "bar-pos"));
    }
    const lines = [
      ...(this.right ? [{ ...this.right, y: this.yRight }] : []),
      ...this.lines.map((line) => ({ ...line, y: this.y, format: this.format })),
    ];
    for (const line of lines) {
      const points = line.values.map((v, n) => (v == null ? null : `${x(n).toFixed(1)},${line.y(v).toFixed(1)}`)).filter(Boolean);
      this.svg.append(s("polyline", { points: points.join(" "), class: "line", style: `stroke:${line.color}`, "stroke-dasharray": line.dash ? "3 5" : null }));
    }
    for (const marker of this.markers) {
      this.svg.append(s("circle", { cx: x(marker.index), cy: this.y(marker.value), r: 4.5, class: "dot", style: `fill:${marker.color}` }));
    }

    const cursor = s("line", { y1: top, y2: top + height, class: "cursor", visibility: "hidden" });
    const dots = lines.map((line) => s("circle", { r: 4, class: "dot", style: `fill:${line.color}`, visibility: "hidden" }));
    const hide = () => { Tooltip.hide(); [cursor, ...dots].forEach((el) => el.setAttribute("visibility", "hidden")); };
    const move = (event) => {
      const offset = event.clientX - this.svg.getBoundingClientRect().left - left;
      const n = Math.max(0, Math.min(this.dates.length - 1, Math.round((offset / width) * (this.dates.length - 1))));
      cursor.setAttribute("x1", x(n));
      cursor.setAttribute("x2", x(n));
      cursor.setAttribute("visibility", "visible");
      const rows = [];
      lines.forEach((line, k) => {
        const value = line.values[n];
        dots[k].setAttribute("visibility", value == null ? "hidden" : "visible");
        if (value == null) return;
        dots[k].setAttribute("cx", x(n));
        dots[k].setAttribute("cy", line.y(value));
        rows.push([line.name, line.format(value), line.color]);
      });
      const bar = this.bars?.items.find((item) => n > item.from && n <= item.to);
      if (bar) rows.push([bar.label, this.format(bar.value)]);
      for (const marker of this.markers) if (marker.index === n) rows.push([marker.label, "", marker.color]);
      Tooltip.show(event, Format.date(this.dates[n]), rows);
    };
    this.svg.append(cursor, ...dots, s("rect", {
      x: left, y: top, width, height, fill: "transparent", onpointermove: move, onpointerdown: move, onpointerleave: hide,
    }));
  }
}

const BarShape = {
  // A bar from the baseline with only its far end rounded.
  path(x, width, base, end, className, color) {
    const size = Math.abs(end - base), radius = Math.min(4, width / 2, size), sign = end < base ? 1 : -1;
    return s("path", {
      class: className, style: color && `fill:${color}`,
      d: `M${x},${base}V${end + sign * radius}Q${x},${end} ${x + radius},${end}H${x + width - radius}Q${x + width},${end} ${x + width},${end + sign * radius}V${base}Z`,
    });
  },
};

// Bars per category. series: [{name, color, values, stack}]; series that share
// a `stack` are piled up, different stacks stand side by side.
class BarChart extends Chart {
  constructor({ labels, series, format, axisFormat = format, details, showTotals, height }) {
    super(height);
    Object.assign(this, { labels, series, format, axisFormat, details, showTotals });
    this.stacks = [...new Set(series.map((one) => one.stack ?? one.name))];
  }

  draw() {
    const inStack = (stack) => this.series.filter((one) => (one.stack ?? one.name) === stack);
    const sums = this.stacks.flatMap((stack) => this.labels.map((_, n) => inStack(stack).reduce((sum, one) => sum + one.values[n], 0)));
    if (!sums.some(Boolean)) return this.empty("Nothing to show for this period");
    this.valueAxis(Chart.extent(sums, true), this.axisFormat);
    const { left, top, width, height } = this.plot;
    const slot = width / this.labels.length;
    const barWidth = Math.max(1.5, Math.min(44, (slot * 0.72) / this.stacks.length));
    this.categoryLabels(this.labels, (n) => left + slot * (n + 0.5));

    this.labels.forEach((label, n) => {
      const group = left + slot * (n + 0.5) - (barWidth * this.stacks.length) / 2;
      this.stacks.forEach((stack, k) => {
        const x = group + k * barWidth, inner = Math.max(1, barWidth - 2);
        const parts = inStack(stack).filter((one) => one.values[n]);
        let sum = 0;
        parts.forEach((one, index) => {
          const from = this.y(sum), to = this.y(sum + one.values[n]);
          sum += one.values[n];
          const isTop = index === parts.length - 1;
          this.svg.append(isTop ? BarShape.path(x, inner, from, to, "", one.color)
            : s("rect", { x, width: inner, y: Math.min(from, to) + 1, height: Math.max(0.5, Math.abs(from - to) - 1), style: `fill:${one.color}` }));
        });
        if (this.showTotals && k === 0 && sum && slot > 34) {
          this.svg.append(s("text", { x: x + inner / 2, y: this.y(sum) - 6, class: "tick", "text-anchor": "middle" }, Format.short(sum)));
        }
      });
      const show = (event) => Tooltip.show(event, label, [
        ...this.series.filter((one) => one.values[n]).map((one) => [one.name, this.format(one.values[n]), one.color]),
        ...(this.details?.(n) || []),
      ]);
      this.svg.append(s("rect", {
        x: left + slot * n, y: top, width: slot, height, class: "hit",
        onpointermove: show, onpointerdown: show, onpointerleave: Tooltip.hide,
      }));
    });
  }
}

class Donut {
  static MAX_SLICES = 8;
  static OTHER = "var(--muted-fill)";

  // Assigns fixed colours: the largest groups get a hue, the rest share grey.
  static color(rank, count) {
    const hues = count <= Donut.MAX_SLICES ? count : Donut.MAX_SLICES - 1;
    return rank < hues ? `var(--series-${rank + 1})` : Donut.OTHER;
  }

  // slices: [{label, value, color}]
  static render(slices, title, subtitle) {
    const size = 300, radius = 122, thickness = 40, total = slices.reduce((sum, slice) => sum + slice.value, 0);
    const svg = s("svg", { viewBox: `0 0 ${size} ${size}`, class: "donut", role: "img", "aria-label": title });
    const circumference = 2 * Math.PI * radius;
    let offset = 0;
    for (const { label, value, color } of slices) {
      const length = (value / total) * circumference;
      const gap = slices.length > 1 ? Math.min(2, length / 3) : 0;
      const show = (event) => Tooltip.show(event, label, [["Worth", Format.euro(value)], ["Share", Format.percent(value / total)]]);
      svg.append(s("circle", {
        cx: size / 2, cy: size / 2, r: radius, fill: "none", "stroke-width": thickness, style: `stroke:${color}`,
        "stroke-dasharray": `${length - gap} ${circumference - length + gap}`, "stroke-dashoffset": -offset,
        transform: `rotate(-90 ${size / 2} ${size / 2})`, onpointermove: show, onpointerdown: show, onpointerleave: Tooltip.hide,
      }));
      offset += length;
    }
    svg.append(
      s("text", { x: size / 2, y: size / 2 - 2, class: "donut-title", "text-anchor": "middle" }, title),
      s("text", { x: size / 2, y: size / 2 + 20, class: "tick", "text-anchor": "middle" }, subtitle));
    return svg;
  }
}

// World map with one bubble per exchange; drag to pan, buttons or wheel+Ctrl to zoom.
class WorldMap {
  static WIDTH = 1000;
  static HEIGHT = 500;
  static RATIO = 2.5; // width / height of the visible part, as in styles.css

  // places: [{name, city, latitude, longitude, value, share}]
  constructor(places, view = { x: 400, y: 50, width: 260 }) {
    this.view = view;
    this.svg = s("svg", { class: "map", role: "img", "aria-label": "Worth by exchange" },
      s("g", { class: "land" }, JSON.parse(document.getElementById("world").textContent).map((d) => s("path", { d }))));
    this.bubbles = s("g");
    this.svg.append(this.bubbles);
    this.places = places;
    this.svg.addEventListener("pointerdown", (event) => this.drag(event));
    this.svg.addEventListener("wheel", (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      this.zoom(event.deltaY > 0 ? 1.2 : 1 / 1.2);
    }, { passive: false });
    this.element = h("div", { class: "map-wrap" }, this.svg, h("div", { class: "map-buttons" },
      h("button", { type: "button", "aria-label": "Zoom in", onclick: () => this.zoom(1 / 1.5) }, "+"),
      h("button", { type: "button", "aria-label": "Zoom out", onclick: () => this.zoom(1.5) }, "−")));
    this.update();
  }

  zoom(factor) {
    const { x, y, width } = this.view;
    const next = Math.max(60, Math.min(WorldMap.WIDTH, width * factor));
    this.view = { x: x + (width - next) / 2, y: y + (width - next) / 2 / WorldMap.RATIO, width: next };
    this.update();
  }

  drag(start) {
    const { x, y, width } = this.view;
    const scale = width / this.svg.getBoundingClientRect().width;
    const move = (event) => {
      this.view = { x: x - (event.clientX - start.clientX) * scale, y: y - (event.clientY - start.clientY) * scale, width };
      this.update();
    };
    const stop = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", stop); };
    addEventListener("pointermove", move);
    addEventListener("pointerup", stop);
  }

  update() {
    const height = this.view.width / WorldMap.RATIO;
    this.view.x = Math.max(0, Math.min(WorldMap.WIDTH - this.view.width, this.view.x));
    this.view.y = Math.max(0, Math.min(WorldMap.HEIGHT - height, this.view.y));
    this.svg.setAttribute("viewBox", `${this.view.x} ${this.view.y} ${this.view.width} ${height}`);
    const unit = this.view.width / 1000;
    const largest = Math.max(...this.places.map((place) => place.value));
    this.bubbles.replaceChildren(...this.places.map((place) => {
      const show = (event) => Tooltip.show(event, place.name, [["City", place.city], ["Worth", Format.euro(place.value)], ["Share", Format.percent(place.share)]]);
      return s("circle", {
        cx: ((place.longitude + 180) / 360) * WorldMap.WIDTH, cy: ((90 - place.latitude) / 180) * WorldMap.HEIGHT,
        r: (6 + 26 * Math.sqrt(place.value / largest)) * unit, class: "bubble",
        onpointermove: show, onpointerleave: Tooltip.hide,
      });
    }));
  }
}
