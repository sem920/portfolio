"""Positions: average-cost accounting and daily valuation."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from itertools import pairwise
from statistics import median

from portfolio.accounting.timeline import Timeline
from portfolio.market.fx import FxRates
from portfolio.models import Quotes, Trade

_EPSILON = 1e-9


@dataclass
class TradeResult:
    """A trade together with the state of the position right after it."""

    trade: Trade
    quantity: float
    cost_basis: float
    realized: float


class PriceHistory:
    """Daily local price and EUR value of one unit, as it traded back then.

    Yahoo adjusts old closes for later splits; statement quantities are not
    adjusted, so the split factor is multiplied back in. Days without a usable
    Yahoo price fall back on the prices of the user's own trades."""

    _TOLERANCE = 1.5  # Yahoo and trade prices may differ by at most this factor
    _SPLIT_WINDOW = timedelta(days=30)

    def __init__(
        self, trades: list[Trade], quotes: Quotes | None, fx: FxRates, timeline: Timeline
    ) -> None:
        self._trades = trades
        self._fx = fx
        self._timeline = timeline
        self.note = "" if quotes else "Yahoo Finance has no prices for this security"
        self.currency = quotes.currency if quotes else self._trade_currency()

        self.splits = self._effective_splits(quotes) if quotes else {}
        closes = self._traded_prices(quotes) if quotes else {}
        if closes and not fx.supports(quotes.currency):
            self.note, closes = f"No exchange rate for {quotes.currency}", {}
        if closes and not self._matches_trades(closes):
            self.note = f"Yahoo's {quotes.ticker} prices do not match your trades"
            closes = {}
        if not closes:
            self.currency = self._trade_currency()

        self.is_live = bool(closes)
        self.fx_rates = [fx.rate(self.currency, day) for day in timeline.days]
        self.local = self._fill(closes)

    def _trade_currency(self) -> str:
        return self._trades[-1].currency or "EUR"

    def _traded_prices(self, quotes: Quotes) -> dict[date, float]:
        factor, result = 1.0, {}
        pending = sorted(self.splits.items())
        for day in sorted(quotes.closes, reverse=True):
            while pending and pending[-1][0] > day:
                factor *= pending.pop()[1]
            result[day] = quotes.closes[day] * factor
        return result

    def _effective_splits(self, quotes: Quotes) -> dict[date, float]:
        """Yahoo's splits, moved to the day the broker actually booked them."""
        splits = dict(quotes.splits)
        for trade in self._trades:
            if trade.kind != "adjust" or abs(trade.ratio - 1) < 0.001:
                continue
            for day, ratio in quotes.splits.items():
                close_in_time = abs(day - trade.date) <= self._SPLIT_WINDOW
                if close_in_time and abs(ratio / trade.ratio - 1) < 0.05:
                    splits.pop(day, None)
            splits[trade.date] = trade.ratio
        return splits

    def _trade_prices(self) -> dict[date, float]:
        """Own trade prices per unit, in this history's currency."""
        return {
            t.date: t.unit_eur / self._fx.rate(self.currency, t.date)
            for t in self._trades
            if t.value_eur > 0
        }

    def _matches_trades(self, closes: dict[date, float]) -> bool:
        ratios = []
        for when, price in self._trade_prices().items():
            nearby = [closes[d] for n in range(5) if (d := when - timedelta(days=n)) in closes]
            if nearby:
                ratios.append(price / nearby[0])
        if not ratios:
            return True
        return 1 / self._TOLERANCE < median(ratios) < self._TOLERANCE

    def _fill(self, closes: dict[date, float]) -> list[float]:
        """Yahoo closes, preceded by a straight line through own trade prices."""
        first_close = min(closes, default=date.max)
        points = {d: p for d, p in self._trade_prices().items() if d < first_close}
        if closes:
            points[first_close] = closes[first_close]
        line = dict(points)
        for (start, low), (end, high) in pairwise(sorted(points.items())):
            for n in range(1, (end - start).days):
                line[start + timedelta(days=n)] = low + (high - low) * n / (end - start).days
        return [price or 0.0 for price in self._timeline.carry_forward(line | closes)]


class Position:
    """Everything held, or once held, in one security."""

    def __init__(
        self, trades: list[Trade], quotes: Quotes | None, fx: FxRates, timeline: Timeline
    ) -> None:
        self.isin = trades[-1].isin
        self.name = trades[-1].name
        self.trades = trades
        self.quotes = quotes
        self.prices = PriceHistory(trades, quotes, fx, timeline)
        self.results = self._account(trades)
        self.start = timeline.index(trades[0].date)
        self.end = len(timeline) - 1 if self.is_open else timeline.index(trades[-1].date)
        self.quantities = self._daily_quantities(timeline)
        self.worth = self._daily_worth()
        self.fx_gain = self._daily_fx_gain()

    @property
    def quantity(self) -> float:
        return self.results[-1].quantity

    @property
    def is_open(self) -> bool:
        return abs(self.quantity) > _EPSILON

    def quantity_on(self, when: date) -> float:
        """Units held at the end of `when`."""
        held = 0.0
        for result in self.results:
            if result.trade.date > when:
                break
            held = result.quantity
        return held

    @staticmethod
    def _account(trades: list[Trade]) -> list[TradeResult]:
        """Average-cost bookkeeping; works for long and short positions.

        The cost basis has the sign of the quantity."""
        quantity = basis = 0.0
        results = []
        for trade in trades:
            realized = 0.0
            if trade.kind == "adjust":
                quantity += trade.quantity
            else:
                closing = min(abs(trade.quantity), abs(quantity)) if quantity * trade.quantity < 0 else 0.0
                opening = abs(trade.quantity) - closing
                if closing:
                    average = basis / quantity
                    direction = 1 if quantity > 0 else -1
                    realized = (trade.unit_eur - average) * closing * direction
                    basis -= average * closing * direction
                basis += trade.unit_eur * opening * (1 if trade.quantity > 0 else -1)
                quantity += trade.quantity
            if abs(quantity) < _EPSILON:
                quantity = basis = 0.0
            results.append(TradeResult(trade, quantity, basis, realized))
        return results

    def _daily_quantities(self, timeline: Timeline) -> list[float]:
        flows = ((trade.date, trade.quantity) for trade in self.trades)
        return timeline.cumulative(flows)

    def _daily_worth(self) -> list[float]:
        return [
            quantity * price * rate
            for quantity, price, rate in zip(self.quantities, self.prices.local, self.prices.fx_rates)
        ]

    def _daily_fx_gain(self) -> list[float]:
        """Cumulative EUR result caused by currency moves alone."""
        rates, total, result = self.prices.fx_rates, 0.0, [0.0]
        for day in range(1, len(rates)):
            held = self.quantities[day - 1] * self.prices.local[day - 1]
            total += held * (rates[day] - rates[day - 1])
            result.append(total)
        return result
