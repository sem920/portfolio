"""Currency conversion to EUR with historical daily rates."""

from __future__ import annotations

from bisect import bisect_right
from datetime import date

from portfolio.models import Quotes


class FxRates:
    """EUR value of one unit of each currency, per day (last known rate)."""

    def __init__(self, quotes: dict[str, Quotes]) -> None:
        """`quotes` maps a currency code to Yahoo's EURxxx=X series."""
        self._series = {
            currency: ([*sorted(q.closes)], [1.0 / q.closes[day] for day in sorted(q.closes)])
            for currency, q in quotes.items()
            if q.closes
        }

    @staticmethod
    def ticker(currency: str) -> str:
        return f"EUR{currency}=X"

    @property
    def currencies(self) -> set[str]:
        return set(self._series)

    def supports(self, currency: str) -> bool:
        return currency == "EUR" or currency in self._series

    def rate(self, currency: str, when: date) -> float:
        if currency in ("", "EUR"):
            return 1.0
        if currency not in self._series:
            raise LookupError(f"No EUR/{currency} exchange rate available from Yahoo Finance.")
        days, rates = self._series[currency]
        return rates[max(bisect_right(days, when) - 1, 0)]

    def to_eur(self, amount: float, currency: str, when: date) -> float:
        return amount * self.rate(currency, when) if amount else 0.0
