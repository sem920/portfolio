"""Risk figures of a single price series, based on weekly returns."""

from __future__ import annotations

from collections.abc import Sequence
from itertools import pairwise
from statistics import covariance, stdev, variance

_WEEK = 5
_WEEKS_PER_YEAR = 52
_MIN_WEEKS = 12

Series = Sequence[float | None]


def weekly_returns(series: Series) -> list[float | None]:
    """Returns over weeks of five weekdays, counted back from the last day."""
    return [b / a - 1 if a and b else None for a, b in pairwise(series[::-_WEEK][::-1])]


class PriceStatistics:
    """Weekly returns avoid the false low betas that daily closes give when
    exchanges in different time zones are compared."""

    def __init__(self, prices: Series, market: Series) -> None:
        self._returns = weekly_returns(prices)
        self._market = weekly_returns(market)

    def beta(self) -> float | None:
        pairs = [
            (own, market)
            for own, market in zip(self._returns, self._market)
            if own is not None and market is not None
        ]
        if len(pairs) < _MIN_WEEKS:
            return None
        own, market = zip(*pairs)
        spread = variance(market)
        return covariance(own, market) / spread if spread else None

    def volatility(self) -> float | None:
        returns = [r for r in self._returns if r is not None]
        return stdev(returns) * _WEEKS_PER_YEAR**0.5 if len(returns) >= _MIN_WEEKS else None
