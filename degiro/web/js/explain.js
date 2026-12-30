// The explanations behind the question marks and column headings, and the box
// that shows them. Each is {text, formula, where: [[symbol, meaning]]},
// with only the text required; a formula may be a list of lines.

const explain = ({ riskFree, marketBenchmark }, index = marketBenchmark) => {
  const { row, frac, sup, root, sum, product, mean, group, under } = M;
  const free = ["R_f", `risk-free rate, ${Format.percent(riskFree, 0)} a year`];
  const own = ["R_p", "your average weekly return × 52"];
  const market = ["R_m", `the same for ${index}`];
  const weekly = ["r_p , r_m", `weekly returns of you and ${index}`];
  const dividendPerShare = ["d_i", "dividend per share over the past 12 months, before tax"];
  const spread = (symbol) => root(row(frac("52", "n − 1"), sum("w"), sup(group(`${symbol}_w − `, mean(symbol)), "2")));
  return {
    // -- return
    performance: {
      text: "Your profit as a share of the money you had invested on average. A deposit counts from the day it arrives (Modified Dietz method).",
      formula: () => row("R = ", frac("P", row("W_0 + ", sum("i"), "F_i · ", frac("T − t_i", "T")))),
      where: [["P", "profit in the period"], ["W_0", "worth at the start"], ["F_i", "deposit, or withdrawal if negative"], ["t_i , T", "days until that deposit, and in the whole period"]],
    },
    timeWeighted: {
      text: "Measures the investments themselves: when you deposited, and how much, makes no difference.",
      formula: () => row("R = ", product("t"), frac("W_t − F_t", "W_{t−1}"), " − 1"),
      where: [["W_t", "worth at the end of day t"], ["F_t", "deposits minus withdrawals that day"], ["R", "return over the whole period"]],
    },
    apy: {
      text: "The time-weighted return as a constant yearly rate, with each year’s gain earning a return too. Known as APY for savings and CAGR for investments. Shown from one year on.",
      formula: () => row(sup(group("1 + R"), "1 / y"), " − 1"),
      where: [["R", "time-weighted return over the whole period"], ["y", "number of years"]],
    },
    apr: {
      text: "The same growth written as twelve times the monthly rate, as banks do for loans. It leaves out the return on earlier gains, so when you gain it is a little lower than the APY.",
      formula: () => row("12 · ", group(sup(group("1 + APY"), "1 / 12"), " − 1")),
    },
    logarithmic: {
      text: "The continuous growth rate. Rises and falls count equally, so these can simply be added over the years. This is the rate the Kelly criterion maximises.",
      formula: () => frac(row("ln", group("1 + R")), "y"),
      where: [["R", "time-weighted return over the whole period"], ["y", "number of years"]],
    },
    average: {
      text: "The plain average of your weekly returns, per year. It is a little higher than the logarithmic return, because it ignores that a loss needs a larger gain to recover. The Sharpe, Sortino and Treynor ratios use this one.",
      formula: () => row("R_p = ", frac("52", "n"), sum("w"), "r_w"),
      where: [["r_w", "return in week w"], ["n", "number of weeks"]],
    },
    simple: {
      text: "Your profit as a share of all the money you put in. It ignores how long that money was invested.",
      formula: () => frac("P", row("W_0 + ", sum("i"), "D_i")),
      where: [["P", "profit in the period"], ["W_0", "worth at the start"], ["D_i", "deposits, withdrawals not subtracted"]],
    },
    irr: {
      text: `The interest over the whole period that turns your deposits into your final worth. Unlike the time-weighted return, it rewards depositing before a rise. For ${index}, the same deposits are made on the same days.`,
      formula: () => row(sum("i"), "F_i ", sup(group("1 + r"), group(row("T − t_i"))), " = W"),
      where: [["r", "the return, found by trying values"], ["F_i", "deposit, or withdrawal if negative; your worth at the start is the first"], ["T − t_i", "part of the period that deposit was invested, 1 for all of it"], ["W", "worth at the end"]],
    },
    xirr: {
      text: "The IRR as a yearly rate, using the exact date of each deposit: the interest a savings account would have needed to give you the same result. Spreadsheets call it XIRR. Shown from one year on.",
      formula: () => row(sup(group("1 + IRR"), "1 / y"), " − 1"),
      where: [["y", "number of years"]],
    },
    dividendReturn: {
      text: "The part of your return that came from dividends you received, after tax. Compare it with the Modified Dietz return.",
      formula: () => frac("Dividends", "Average invested capital"),
    },
    profit: {
      text: "What your worth gained beyond the money you added.",
      formula: () => row("P = W_1 − W_0 − F"),
      where: [["W_0 , W_1", "worth at the start and end"], ["F", "deposits minus withdrawals"]],
    },
    turnover: {
      text: "How much of your portfolio you replaced. At 100%, you sold and bought as much as you own on average.",
      formula: () => frac(row("min", group("Purchases , Sales")), "Average worth"),
    },
    netCosts: { text: "What was charged in this period, less what you earned on top.", formula: () => row("Costs + Dividend tax − Income") },

    // -- risk
    volatility: {
      text: "How strongly your weekly returns swing around their average. In roughly two out of three years, the return ends within one volatility of the average.",
      formula: () => row("σ_p = ", spread("r")),
      where: [["r_w", "return in week w"], [mean("r"), "average weekly return"], ["n", "number of weeks"]],
    },
    drawdown: {
      text: "The deepest fall from a previous high, without the effect of deposits.",
      formula: () => row("D = ", under("min", "t"), group(frac("V_t", row(under("max", "s ≤ t"), "V_s")), " − 1")),
      where: [["V_t", "growth of your portfolio up to day t"]],
    },
    sharpe: {
      text: "The return you got for each unit of risk, above what is safe. Higher is better; above 1 is generally seen as good.",
      formula: () => frac("R_p − R_f", "σ_p"),
      where: [own, free, ["σ_p", "volatility per year"]],
    },
    sortino: {
      text: "Like the Sharpe ratio, but only disappointing weeks count as risk. Large gains no longer lower the score.",
      formula: () => [frac("R_p − R_f", "σ_d"), row("σ_d = ", root(row(frac("52", "n"), sum("w"), row("min"), sup(group("0 , r_w − ", frac("R_f", "52")), "2"))))],
      where: [own, free, ["σ_d", "downside volatility"], ["n", "number of weeks"]],
    },
    calmar: {
      text: "Your yearly return compared with the worst fall you had to sit through.",
      formula: () => frac("R", "| D |"),
      where: [["R", "time-weighted return per year (APY)"], ["D", "largest drawdown"]],
    },
    badWeek: {
      text: "One in twenty weeks was this bad or worse. Also known as value at risk (95%, one week).",
      formula: () => row("Share of weeks ~", group("r_w ≤ L"), " = 5 %"),
      where: [["r_w", "return in week w"], ["L", "the figure shown"]],
    },
    positiveWeeks: { text: "The share of weeks in which you had a gain.", formula: () => frac("Weeks with ~ r_w > 0", "All weeks"), where: [["r_w", "return in week w"]] },
    weeklyReturns: { text: "How often each weekly return occurred. Bars further to the left are worse weeks, and a wide chart means strong swings." },

    // -- against the index
    indexReturn: {
      text: "Compare this with your time-weighted return: neither depends on when you deposited.",
      formula: () => row("R = ", frac("I_1", "I_0"), " − 1"),
      where: [["I_0 , I_1", `${index} in EUR at the start and end`]],
    },
    beta: {
      text: `How far you move on average when ${index} moves 1%. Below 1 you react less than the index, above 1 more.`,
      formula: () => row("β = ", frac(row("Cov", group("r_p , r_m")), row("Var", group("r_m")))),
      where: [weekly],
    },
    alpha: {
      text: "Your return beyond what your sensitivity to the index explains. With a low beta you are expected to earn less when the index rises, and alpha takes that into account.",
      formula: () => row("α = R_p − ", group("R_f + β ", group("R_m − R_f"))),
      where: [own, market, free, ["β", `your beta against ${index}`]],
    },
    treynor: {
      text: "Like the Sharpe ratio, but it only counts risk that comes from the index. Not shown for a beta below 0.1, where the result means nothing. The beta of the index itself is 1, so its ratio is simply its return above the risk-free rate.",
      formula: () => frac("R_p − R_f", "β"),
      where: [own, free, ["β", `your beta against ${index}`]],
    },
    trackingError: {
      text: "How much your weekly returns differ from those of the index. Zero means you follow it exactly.",
      formula: () => row("T = ", spread("d")),
      where: [["d_w", `your return minus that of ${index} in week w`], [mean("d"), "average of those differences"], ["n", "number of weeks"]],
    },
    informationRatio: {
      text: "How consistently you beat the index: the extra return for each unit of difference with it. Negative means you stayed behind.",
      formula: () => frac("R_p − R_m", "T"),
      where: [own, market, ["T", "tracking error"]],
    },
    capture: {
      text: "How much of the index’s rises and falls you got. Best is a high first figure and a low second one: joining in when it rises, but not when it falls.",
      formula: () => row("Up = ", frac(row("Average ~ r_p"), row("Average ~ r_m")), " ~ when ~ r_m > 0"),
      where: [weekly, ["Down", "the same for the weeks in which the index fell"]],
    },
    correlation: {
      text: "Whether you move together with the index: 1 is always, 0 is not at all. If it is low, beta, alpha and the Treynor ratio say little.",
      formula: () => row("ρ = ", frac(row("Cov", group("r_p , r_m")), "σ_p σ_m")),
      where: [weekly, ["σ_p , σ_m", "how strongly each of them swings"], [sup("ρ", "2"), "the part of your movements the index explains (R²)"]],
    },

    // -- months
    difference: {
      text: `Simply your return minus that of ${index}. It does not consider how much risk you took: a cautious portfolio stays behind in a rising market, even if it does well for its risk.`,
      formula: () => row("r_p − r_m"),
      where: [["r_p , r_m", `return of you and ${index} in that month or year`]],
    },
    monthlyAlpha: {
      text: `Your return minus what could be expected from your beta. With a beta of 0.5, you are expected to get half of the index’s rise above the risk-free rate, and half of its fall. At a beta of 1 it equals the difference.`,
      formula: () => row("r_p − ", group("r_f + β ", group("r_m − r_f"))),
      where: [["r_p , r_m", `return of you and ${index} in that month or year`], ["r_f", `risk-free rate for that time, ${Format.percent(riskFree, 0)} a year`], ["β", "your beta over your whole history"]],
    },

    // -- per holding
    worthShare: { text: "Of the securities listed here, without cash.", formula: () => row("w_i = ", frac("W_i", row(sum("j"), "W_j"))), where: [["W_i", "worth of holding i"]] },
    riskShare: {
      text: "How much of the ups and downs of the whole this holding causes. Negative means it dampens them.",
      formula: () => frac(row("w_i ", sum("j"), "w_j σ_{i j}"), sup("σ_p", "2")),
      where: [["w_i", "share of worth"], ["σ_{i j}", "covariance between holdings i and j"], [sup("σ_p", "2"), "variance of all of them together"]],
    },
    riskGap: { text: "Share of risk minus share of worth. Positive means the holding is riskier than its size suggests." },
    holdingCorrelation: { text: "How closely this holding moves with all these holdings together." },
    pairCorrelation: {
      text: "Whether two holdings move together: 1 is always, 0 is unrelated, below 0 is in opposite directions.",
      formula: () => row("ρ_{i j} = ", frac("σ_{i j}", "σ_i σ_j")),
      where: [["σ_{i j}", "covariance of their weekly returns"], ["σ_i", "volatility of holding i"]],
    },
    holdingBeta: {
      text: `How far this security moves on average when ${marketBenchmark} moves 1%.`,
      formula: () => row("β = ", frac(row("Cov", group("r_i , r_m")), row("Var", group("r_m")))),
      where: [["r_i , r_m", `weekly returns of the security and ${marketBenchmark}`]],
    },
    dayChange: { text: "Price change against the previous trading day.", formula: () => row(frac("P_t", "P_{t−1}"), " − 1"), where: [["P_t", "price on day t"]] },
    priceChange: { text: "Change of the share price while you held it in this period.", formula: () => row(frac("P_1", "P_0"), " − 1"), where: [["P_0 , P_1", "first and last price in the period"]] },
    totalResult: { text: "Everything this security brought you so far.", formula: () => row("Unrealized + Realized + Dividends − Costs") },
    totalShare: { text: "Total result as a share of everything you ever bought in this security.", formula: () => frac("Total result", "Total purchases") },
    basis: { text: "What you paid for the units you still hold, excluding fees.", formula: () => row("Units ~ × ~ Average purchase price") },

    // -- dividends
    expected: {
      text: "Payments that were announced, plus an estimate that repeats last year’s payments for the units you hold now.",
      formula: () => row("Units ~ × ~ Dividend per share"),
    },
    yield: { text: "The dividend of the past 12 months as a share of what your securities are worth now.", formula: () => frac("PADI", "Worth of securities") },
    yieldOnCost: { text: "The same dividend as a share of what you paid for them.", formula: () => frac("PADI", "Total invested") },
    padi: {
      text: "Projected annual dividend income: what you would receive in a year if every company repeats its payments.",
      formula: () => row("PADI = ", sum("i"), "n_i · d_i"),
      where: [["n_i", "units you hold"], dividendPerShare],
    },
    padiGrowth: {
      text: "Growth per year of your projected income, both from buying more and from higher dividends.",
      formula: () => row(sup(group(frac("PADI now", "PADI before")), "1 / y"), " − 1"),
      where: [["y", "years between the two"]],
    },
    dividendGrowth: {
      text: "How fast the companies raise their dividends per year, in EUR. Holdings that pay you more count more.",
      formula: () => row("g = ", sum("i"), "w_i ", group(sup(group(frac("d_i", "b_i")), "1 / y"), " − 1")),
      where: [["w_i", "share of your PADI"], dividendPerShare, ["b_i", "the same, y years earlier"]],
    },
    shareGrowth: { text: "Growth per year of the dividend per share, in EUR.", formula: () => row(sup(group(frac("d", "b")), "1 / y"), " − 1"), where: [["d , b", "dividend per share now and y years ago"]] },
    payments: { text: "Payments received + payments still expected." },
    dividendPerShare: { text: "Total of the past 12 months, before tax, in EUR." },
  };
};

const Explanation = {
  show(anchor, title, { text, formula, where = [] }) {
    clearTimeout(Explanation.timer);
    const box = document.getElementById("explanation");
    box.replaceChildren(
      h("strong", {}, title), h("p", {}, text), ...(formula ? [h("div", { class: "formula" }, [formula()].flat().map((line) => M.formula(line)))] : []),
      ...(where.length ? [h("dl", {}, where.map(([symbol, meaning]) => [h("dt", {}, M.formula(symbol, false)), h("dd", {}, meaning)]))] : []));
    box.showPopover();
    const place = anchor.getBoundingClientRect(), { offsetWidth: width, offsetHeight: height } = box;
    const below = place.bottom + 8;
    box.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, place.left + place.width / 2 - width / 2))}px`;
    box.style.top = `${below + height < innerHeight - 8 ? below : Math.max(8, place.top - height - 8)}px`;
  },
  hide() {
    clearTimeout(Explanation.timer);
    document.getElementById("explanation").hidePopover();
  },

  // Event handlers that show an explanation while the mouse rests on something.
  onHover(title, about, delay = 0) {
    return {
      onpointerenter: (event) => {
        if (event.pointerType !== "mouse") return;
        const anchor = event.currentTarget;
        clearTimeout(Explanation.timer);
        Explanation.timer = setTimeout(() => anchor.isConnected && Explanation.show(anchor, title, about), delay);
      },
      onpointerleave: (event) => { if (event.pointerType === "mouse") Explanation.hide(); },
    };
  },

  // The question mark itself: also works by tapping it or with the keyboard.
  mark(title, about) {
    return h("button", {
      type: "button", class: "hint", "aria-label": `About ${title}`, "aria-describedby": "explanation", ...Explanation.onHover(title, about),
      onfocus: (event) => Explanation.show(event.currentTarget, title, about), onclick: (event) => Explanation.show(event.currentTarget, title, about),
      onblur: Explanation.hide, onkeydown: (event) => { if (event.key === "Escape") { event.preventDefault(); Explanation.hide(); } },
    }, "?");
  },
};
