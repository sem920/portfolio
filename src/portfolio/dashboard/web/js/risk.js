// Risk calculations for the Analysis page.

const Stats = {
  WEEKS: 52,
  mean: (values) => values.reduce((sum, v) => sum + v, 0) / values.length,
  covariance(a, b) {
    const meanA = Stats.mean(a), meanB = Stats.mean(b);
    return a.reduce((sum, v, n) => sum + (v - meanA) * (b[n] - meanB), 0) / (a.length - 1);
  },
  // Compounds daily returns into weeks (five weekdays).
  weekly(returns) {
    const weeks = [];
    for (let n = returns.length % 5; n < returns.length; n += 5) weeks.push(returns.slice(n, n + 5).reduce((growth, r) => growth * (1 + r), 1) - 1);
    return weeks;
  },
  perYear: (weeks) => Stats.mean(weeks) * Stats.WEEKS,
  volatility: (weeks) => Math.sqrt(Stats.covariance(weeks, weeks) * Stats.WEEKS),
  sharpe: (weeks, free) => (Stats.perYear(weeks) - free) / Stats.volatility(weeks),
  beta: (weeks, market) => Stats.covariance(weeks, market) / Stats.covariance(market, market),
};

// Return and risk of one investment over a period: your account, or an index in
// which the same deposits were made on the same days. Figures are null when the
// period is too short for them.
class Track {
  // returns: per day after `from`; worth: per day from `from` on.
  constructor(portfolio, from, to, returns, worth) {
    Object.assign(this, { portfolio, from, to, returns, worth });
    const { deposits, dayNumbers } = portfolio;
    this.flows = returns.map((_, n) => deposits[from + n + 1] - deposits[from + n]);
    this.free = portfolio.riskFree;
    this.length = dayNumbers[to] - dayNumbers[from]; // in days
    this.years = this.length / 365.25;
    this.weeks = Stats.weekly(returns);
    this.isLongEnough = this.weeks.length > 8;
    this.isFullYear = this.years > 0.98; // from here on, a rate per year makes sense
  }

  growthCurve() {
    let growth = 1;
    return [1, ...this.returns.map((r) => (growth *= 1 + r))];
  }
  drawdowns() {
    let peak = 0;
    return this.growthCurve().map((level) => level / (peak = Math.max(peak, level)) - 1);
  }

  // -- returns that ignore when money was deposited

  timeWeighted() { return this.growthCurve().at(-1) - 1; }
  annual(value) { return this.isFullYear && value > -1 ? (1 + value) ** (1 / this.years) - 1 : null; }
  apy() { return this.annual(this.timeWeighted()); }
  apr() {
    const apy = this.apy();
    return apy == null ? null : 12 * ((1 + apy) ** (1 / 12) - 1);
  }
  logarithmic() {
    const apy = this.apy();
    return apy == null ? null : Math.log(1 + apy);
  }
  average() { return this.isLongEnough ? Stats.perYear(this.weeks) : null; }

  // -- returns on the money that was deposited

  profit() { return this.worth.at(-1) - this.worth[0] - this.flows.reduce((sum, v) => sum + v, 0); }
  dietz() { return new CapitalMeter(this.portfolio, this.from).rate(this.to, this.profit()); }
  simple() {
    const invested = this.worth[0] + this.flows.reduce((sum, v) => sum + Math.max(0, v), 0);
    return invested > 1 ? this.profit() / invested : null;
  }
  // Internal rate of return over the whole period: the interest that turns the
  // deposits into the final worth.
  irr() {
    const { dayNumbers } = this.portfolio;
    const flows = [[this.from, this.worth[0]], ...this.flows.map((amount, n) => [this.from + n + 1, amount])].filter(([, amount]) => amount)
      .map(([day, amount]) => [(dayNumbers[this.to] - dayNumbers[day]) / this.length, amount]);
    const surplus = (rate) => flows.reduce((sum, [share, amount]) => sum + amount * (1 + rate) ** share, 0) - this.worth.at(-1);
    let low = -0.99, high = 100;
    if (surplus(low) > 0 || surplus(high) < 0) return null;
    for (let n = 0; n < 80; n++) {
      const middle = (low + high) / 2;
      if (surplus(middle) < 0) low = middle; else high = middle;
    }
    return low;
  }
  xirr() {
    const irr = this.irr();
    return irr == null ? null : this.annual(irr);
  }

  // -- risk

  volatility() { return this.isLongEnough ? Stats.volatility(this.weeks) : null; }
  deepest() { return Math.min(...this.drawdowns()); }
  // Return that only one in twenty weeks stayed below.
  badWeek() { return this.weeks.length >= 20 ? [...this.weeks].sort((a, b) => a - b)[Math.floor(this.weeks.length / 20)] : null; }
  positiveWeeks() { return this.isLongEnough ? this.weeks.filter((r) => r > 0).length / this.weeks.length : null; }
  sharpe() { return this.isLongEnough ? Stats.sharpe(this.weeks, this.free) : null; }
  // Like Sharpe, but only weeks below the risk-free rate count as risk.
  sortino() {
    if (!this.isLongEnough) return null;
    const shortfall = this.weeks.map((r) => Math.min(0, r - this.free / Stats.WEEKS) ** 2);
    return (Stats.perYear(this.weeks) - this.free) / Math.sqrt(Stats.perYear(shortfall));
  }
  calmar() { return this.isFullYear && this.deepest() < 0 ? this.apy() / -this.deepest() : null; }
}

// Your account beside an index over one period. Ratios use weekly returns, which
// evens out different closing times.
class RiskAnalysis {
  constructor(portfolio, from, to, index = portfolio.marketBenchmark) {
    Object.assign(this, { portfolio, from, to, index });
    this.days = portfolio.range(from + 1, to);
  }

  get own() {
    const { total, deposits } = this.portfolio;
    const returns = () => this.days.map((day) => {
      const before = total[day - 1];
      return before > 10 ? (total[day] - (deposits[day] - deposits[day - 1])) / before - 1 : 0;
    });
    return (this._own ??= new Track(this.portfolio, this.from, this.to, returns(), total.slice(this.from, this.to + 1)));
  }
  // Null when the index has no prices at the start of the period.
  get market() {
    const levels = this.portfolio.benchmarks[this.index];
    if (levels?.[this.from] == null) return null;
    const returns = () => this.days.map((day) => levels[day] / levels[day - 1] - 1);
    return (this._market ??= new Track(this.portfolio, this.from, this.to, returns(), this.portfolio.benchmarkWorth(this.index, this.from, this.to)));
  }

  // Calls `figure` with both series of weeks, when there are enough of them.
  compare(figure) { return this.market && this.own.isLongEnough ? figure(this.own.weeks, this.market.weeks) : null; }

  beta() { return this.compare(Stats.beta); }
  alpha() {
    const free = this.portfolio.riskFree;
    return this.compare((own, market) => Stats.perYear(own) - free - this.beta() * (Stats.perYear(market) - free));
  }
  // Dividing by a beta near zero gives a meaningless number.
  treynor() {
    return this.compare((own) => this.beta() > 0.1 ? (Stats.perYear(own) - this.portfolio.riskFree) / this.beta() : null);
  }
  // The beta of the index is 1, which leaves its return above the risk-free rate.
  marketTreynor() { return this.compare((_, market) => Stats.perYear(market) - this.portfolio.riskFree); }
  trackingError() { return this.compare((own, market) => Stats.volatility(own.map((r, n) => r - market[n]))); }
  informationRatio() {
    return this.compare((own, market) => (Stats.perYear(own) - Stats.perYear(market)) / this.trackingError());
  }
  correlation() {
    return this.compare((own, market) =>
      Stats.covariance(own, market) / Math.sqrt(Stats.covariance(own, own) * Stats.covariance(market, market)));
  }
  // Average return in the weeks the index rose (or fell), as a share of the index's.
  capture(isUp) {
    return this.compare((own, market) => {
      const weeks = market.map((_, n) => n).filter((n) => (isUp ? market[n] > 0 : market[n] < 0));
      return weeks.length ? Stats.mean(weeks.map((n) => own[n])) / Stats.mean(weeks.map((n) => market[n])) : null;
    });
  }

  // `figure` over every 52 weeks: [{day, value}], each with the last day it covers.
  rolling(figure) {
    const own = this.own.weeks, market = this.market?.weeks, length = Stats.WEEKS;
    const ends = this.days.filter((_, n) => (this.days.length - 1 - n) % 5 === 0).slice(-own.length);
    return ends.slice(length - 1).map((day, n) => {
      const value = figure(own.slice(n, n + length), market?.slice(n, n + length));
      return { day, value: Number.isFinite(value) ? value : null };
    });
  }
}

// How the securities held today moved together over the past 52 weeks.
class HoldingRisk {
  constructor(portfolio) {
    const held = portfolio.positions.filter((p) => p.worthAt(portfolio.last) > 0);
    this.holdings = held.filter((p) => p.weekly).sort((a, b) => b.worthAt(portfolio.last) - a.worthAt(portfolio.last));
    this.leftOut = held.filter((p) => !p.weekly);
    const worth = this.holdings.map((p) => p.worthAt(portfolio.last));
    const total = worth.reduce((sum, v) => sum + v, 0);
    this.weights = worth.map((v) => v / total);
    this.covariance = this.holdings.map((a) => this.holdings.map((b) => Stats.covariance(a.weekly, b.weekly)));
  }

  correlation(i, j) { return this.covariance[i][j] / Math.sqrt(this.covariance[i][i] * this.covariance[j][j]); }

  // A holding's share in the variance of the whole: w_i (C w)_i / w'C w.
  rows() {
    const marginal = this.covariance.map((row) => row.reduce((sum, v, n) => sum + v * this.weights[n], 0));
    const variance = marginal.reduce((sum, v, n) => sum + v * this.weights[n], 0);
    return this.holdings.map((holding, n) => ({
      holding, weight: this.weights[n], risk: (this.weights[n] * marginal[n]) / variance,
      volatility: Math.sqrt(this.covariance[n][n] * Stats.WEEKS),
      correlation: marginal[n] / Math.sqrt(variance * this.covariance[n][n]),
    }));
  }

  // Starts with the largest holding; each next one is the most like the last.
  similarOrder() {
    const order = [0], left = new Set(this.holdings.keys());
    left.delete(0);
    while (left.size) {
      const last = order[order.length - 1];
      const next = [...left].reduce((best, n) => (this.correlation(last, n) > this.correlation(last, best) ? n : best));
      order.push(next);
      left.delete(next);
    }
    return order;
  }

  pairs() {
    return this.holdings.flatMap((a, i) => this.holdings.slice(i + 1).map((b, k) => ({ a, b, correlation: this.correlation(i, i + 1 + k) })))
      .sort((x, y) => y.correlation - x.correlation);
  }
}
