// The portfolio as numbers: everything the pages show is computed here.

// Days are indexes into `days`. A period (from, to] starts at the close of
// day `from`, so profit(from, to) covers the days after `from` up to `to`.
class Portfolio {
  constructor(data) {
    Object.assign(this, data);
    this.last = this.days.length - 1;
    this.today = this.days[this.last];
    this.dayNumbers = this.days.map(Dates.number);
    this.positions = data.positions.map((position, index) => new Holding(position, index, this));
    this.total = this.cash.map((cash, day) => cash + this.positions.reduce((sum, p) => sum + p.worthAt(day), 0));
    this.dividends = data.dividends.map((d) => ({
      ...d, day: this.indexOf(d.date), net: d.gross - d.tax, holding: this.positions[d.position] ?? null,
    }));
    this.received = this.dividends.filter((d) => d.status === "received");
    this.costs = data.costs.map(([day, position, category, amount]) => ({ day, position, category, amount }));
    // Skip the first days when the account was still practically empty.
    this.start = Math.max(0, this.deposits.findIndex((sum) => sum > 10) - 1);
  }

  // First day on or after the date, capped at today.
  indexOf(iso) {
    let low = 0, high = this.last;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.days[middle] < iso) low = middle + 1; else high = middle;
    }
    return low;
  }
  // Last day on or before the date.
  indexBefore(iso) {
    const index = this.indexOf(iso);
    return this.days[index] > iso ? Math.max(0, index - 1) : index;
  }

  static PERIODS = { ytd: "YTD", w: "W", m: "M", y: "Y", "3y": "3Y", "5y": "5Y", max: "Max" };
  period({ key, from, to }) {
    const now = this.today;
    const starts = {
      ytd: () => Dates.addDays(`${now.slice(0, 4)}-01-01`, -1),
      w: () => Dates.addDays(now, -7),
      m: () => Dates.addMonths(now, -1),
      y: () => Dates.addMonths(now, -12),
      "3y": () => Dates.addMonths(now, -36),
      "5y": () => Dates.addMonths(now, -60),
      max: () => this.days[0],
      custom: () => Dates.addDays(from || now, -1),
    };
    const end = key === "custom" && to ? this.indexBefore(to) : this.last;
    return { from: Math.min(Math.max(this.start, this.indexBefore(starts[key]())), Math.max(end - 1, 0)), to: end };
  }

  sum(list, from, to, value, filter = () => true) {
    return list.reduce((sum, item) => item.day > from && item.day <= to && filter(item) ? sum + value(item) : sum, 0);
  }
  costsOf(position, from, to) {
    return this.sum(this.costs, from, to, (c) => c.amount, (c) => c.position === position);
  }
  dividendsOf(position, from, to, value = (d) => d.net) {
    return this.sum(this.received, from, to, value, (d) => d.position === position);
  }

  profit(from, to) {
    return this.total[to] - this.total[from] - (this.deposits[to] - this.deposits[from]);
  }

  // Splits the profit into parts that add up exactly.
  breakdown(from, to) {
    const parts = this.positions.map((p) => p.performance(from, to));
    const add = (key) => parts.reduce((sum, part) => sum + part[key], 0);
    const costs = this.sum(this.costs, from, to, (c) => c.amount, (c) => c.amount > 0);
    const income = -this.sum(this.costs, from, to, (c) => c.amount, (c) => c.amount < 0);
    const profit = this.profit(from, to);
    const dividends = this.sum(this.received, from, to, (d) => d.net);
    const price = add("price"), realized = add("realized");
    // Currency effect on securities plus whatever cash gained or lost in conversion.
    const currency = profit - price - dividends + costs - income;
    return { profit, price, currency, dividends, costs, income, realized, unrealized: price + currency - realized };
  }

  // Average capital at work: opening worth plus deposits weighted by time.
  capital(from, to) {
    return new CapitalMeter(this, from).at(to);
  }

  // Return on average capital for every day in the period (Modified Dietz).
  returns(from, to) {
    const meter = new CapitalMeter(this, from);
    return this.range(from, to).map((day) => meter.rate(day, this.profit(from, day)));
  }

  // Says which of these indices leave out dividends.
  dividendNote(names) {
    const without = names.filter((name) => !this.withDividends.includes(name));
    if (!without.length) return "Dividends are included.";
    return without.length === names.length ? "Dividends are not included, which makes your own result look better." : `Dividends are included, except for ${without.join(", ")}.`;
  }

  // Worth per day if the same deposits on the same days had bought an index.
  benchmarkWorth(name, from, to) {
    const levels = this.benchmarks[name];
    if (!levels || levels[from] == null) return null;
    let units = this.total[from] / levels[from];
    return this.range(from, to).map((day) => {
      if (day > from) units += (this.deposits[day] - this.deposits[day - 1]) / levels[day];
      return units * levels[day];
    });
  }
  benchmarkReturns(name, from, to) {
    const meter = new CapitalMeter(this, from);
    return this.benchmarkWorth(name, from, to)?.map((worth, n) =>
      meter.rate(from + n, worth - this.total[from] - (this.deposits[from + n] - this.deposits[from])));
  }

  range(from, to) {
    return Array.from({ length: to - from + 1 }, (_, n) => from + n);
  }

  // Splits a period into calendar buckets: [{start, from, to}].
  buckets(from, to, unit) {
    const result = [];
    for (let day = from + 1; day <= to; day++) {
      const start = Buckets.start(this.days[day], unit);
      const current = result[result.length - 1];
      if (current?.start === start) current.to = day;
      else result.push({ start, from: day - 1, to: day });
    }
    return result;
  }

  turnover(from, to) {
    const traded = { buy: 0, sell: 0 };
    for (const holding of this.positions) {
      for (const t of holding.trades) if (t.day > from && t.day <= to && traded[t.kind] != null) traded[t.kind] += t.eur;
    }
    const days = this.range(from, to);
    const average = days.reduce((sum, day) => sum + this.total[day], 0) / days.length;
    return average > 0 ? Math.min(traded.buy, traded.sell) / average : 0;
  }

  // Projected annual dividend income per month end; month -1 is today.
  incomeAt(month) {
    return this.positions.reduce((sum, p) => sum + p.padi.at(month), 0);
  }
}

// Walks forward through a period, keeping time-weighted capital up to date.
class CapitalMeter {
  constructor(portfolio, from) {
    this.portfolio = portfolio;
    this.from = from;
    this.day = from;
    this.flows = 0;
    this.flowTimes = 0;
  }
  at(day) {
    const { deposits, dayNumbers, total } = this.portfolio;
    const begin = dayNumbers[this.from];
    while (this.day < day) {
      this.day++;
      const flow = deposits[this.day] - deposits[this.day - 1];
      this.flows += flow;
      this.flowTimes += flow * (dayNumbers[this.day] - 1 - begin); // money works from the morning on
    }
    const elapsed = dayNumbers[day] - begin;
    return total[this.from] + (elapsed ? (this.flows * elapsed - this.flowTimes) / elapsed : 0);
  }
  rate(day, profit) {
    const capital = this.at(day);
    return capital > 1 ? profit / capital : 0;
  }
}

class Holding {
  constructor(data, index, portfolio) {
    Object.assign(this, data);
    this.index = index;
    this.portfolio = portfolio;
    this.end = this.start + this.worth.length - 1;
    // Prices as traded back then, restated in today's units for comparisons.
    this.adjustedPrice = this.price.map((price, n) =>
      this.splits.reduce((value, [day, ratio]) => (this.start + n < day ? value / ratio : value), price));
  }

  at(series, day) {
    return day < this.start ? 0 : series[Math.min(day, this.end) - this.start];
  }
  worthAt(day) { return day > this.end ? 0 : this.at(this.worth, day); }
  priceAt(day) { return this.at(this.price, day); }
  // Price change between two days, or null when not held on the first.
  priceChange(from, to) {
    const before = this.at(this.adjustedPrice, from);
    return to > from && before ? this.at(this.adjustedPrice, to) / before - 1 : null;
  }

  // Units, cost basis and results up to and including a day.
  stateAt(day) {
    const state = { held: 0, basis: 0, realized: 0, bought: 0, since: null };
    for (const t of this.trades) {
      if (t.day > day) break;
      if (!state.held && t.held) state.since = t.date;
      state.realized += t.realized;
      if (t.kind === "buy") state.bought += t.eur;
      state.held = t.held;
      state.basis = t.basis;
    }
    return state;
  }

  // Everything the holdings table shows for one day.
  snapshot(day) {
    const portfolio = this.portfolio;
    const state = this.stateAt(day);
    const worth = this.worthAt(day);
    const dividends = portfolio.dividendsOf(this.index, -1, day);
    const costs = portfolio.costsOf(this.index, -1, day);
    const unrealized = worth - state.basis;
    const total = unrealized + state.realized + dividends - costs;
    const month = portfolio.months.findIndex((m) => m >= portfolio.days[day]);
    const income = this.padi[month];
    return {
      ...state, holding: this, worth, dividends, costs, unrealized, total, income,
      unrealizedShare: state.basis ? unrealized / Math.abs(state.basis) : null,
      totalShare: state.bought ? total / state.bought : null,
      price: this.priceAt(day),
      change: day > 0 && this.worthAt(day - 1) ? this.priceChange(day - 1, day) : null,
      yield: worth > 0 ? income / worth : null,
      yieldOnCost: state.basis > 0 ? income / state.basis : null,
    };
  }

  performance(from, to) {
    const inPeriod = this.trades.filter((t) => t.day > from && t.day <= to);
    const invested = inPeriod.reduce((sum, t) => sum + (t.kind === "buy" ? t.eur : t.kind === "sell" ? -t.eur : 0), 0);
    const begin = this.worthAt(from), end = this.worthAt(to);
    const currency = this.at(this.fxGain, to) - this.at(this.fxGain, from);
    const price = end - begin - invested - currency;
    const dividends = this.portfolio.dividendsOf(this.index, from, to);
    const costs = this.portfolio.costsOf(this.index, from, to);
    return {
      holding: this, begin, end, price, currency, dividends, costs, invested,
      profit: price + currency + dividends - costs,
      realized: inPeriod.reduce((sum, t) => sum + t.realized, 0),
      priceChange: this.priceChange(Math.max(from, this.start), Math.min(to, this.end)),
      active: Boolean(begin || end || inPeriod.length || dividends || costs),
      isNew: !begin && Boolean(end), isClosed: !end && Boolean(begin || inPeriod.length),
    };
  }

  // Yearly growth of the dividend per share over 1, 2, 3 or 5 years.
  dividendGrowth(years) {
    const before = this.perShare[{ 1: 1, 2: 2, 3: 3, 5: 4 }[years]];
    return before > 0 && this.perShare[0] > 0 ? (this.perShare[0] / before) ** (1 / years) - 1 : null;
  }
}
