"""Expected dividends and dividend growth of one position."""

from __future__ import annotations

from collections import defaultdict
from datetime import date, timedelta
from itertools import pairwise
from statistics import median

from portfolio.accounting.position import Position
from portfolio.market.fx import FxRates
from portfolio.models import Dividend, SecurityProfile

_YEAR = timedelta(days=365)
_DAY = timedelta(days=1)


class DividendOutlook:
    """Combines Yahoo's dividend history with what was really received.

    Yahoo is inconsistent about units (pence or pounds, foreign payout
    currency), so amounts per share are scaled to match past receipts."""

    _MAX_PAYMENT_DELAY = timedelta(days=75)
    _DEFAULT_DELAY = timedelta(days=21)
    _DEFAULT_TAX_RATE = 0.15
    _SAME_PAYMENT = timedelta(days=45)

    def __init__(
        self,
        position: Position,
        receipts: list[Dividend],
        profile: SecurityProfile,
        fx: FxRates,
        statement_end: date,
        today: date,
    ) -> None:
        self._position = position
        self._profile = profile
        self._fx = fx
        self._statement_end = statement_end
        self._today = today
        self._quotes = position.quotes if position.prices.is_live else None
        self._per_share = self._without_duplicates(self._quotes.dividends if self._quotes else {})

        paid = [r for r in receipts if r.gross_eur > 0]
        for receipt in paid:
            receipt.ex_date = self._ex_date_of(receipt)
        matched = [r for r in paid if r.ex_date]
        self._settled = {r.ex_date for r in matched}
        self._delay = (
            timedelta(days=median((r.date - r.ex_date).days for r in matched))
            if matched else self._DEFAULT_DELAY
        )
        gross = sum(r.gross_eur for r in paid)
        self.tax_rate = (
            min(max(sum(r.tax_eur for r in paid) / gross, 0.0), 0.5)
            if gross else self._DEFAULT_TAX_RATE
        )
        self._scale = self._receipt_scale(matched)

    @property
    def ex_dates(self) -> list[date]:
        return sorted(self._per_share)

    def upcoming(self) -> list[Dividend]:
        """Payments not in the statement yet, up to one year ahead."""
        if not self._quotes:
            return []
        announced = self._announced()
        estimated = [
            self._expected(ex + _YEAR, self._share_eur(ex), "estimated")
            for ex in self._per_share
            if self._today - _YEAR < ex <= self._today
            and not any(
                abs(a.ex_date - (ex + _YEAR)) < self._SAME_PAYMENT for a in announced
            )
        ]
        return [d for d in announced + estimated if d.gross_eur > 0.004]

    def yearly_per_share(self, when: date) -> float:
        """EUR per share over the 12 months up to `when`, in today's units."""
        return sum(self._share_eur(ex) for ex in self._per_share if when - _YEAR < ex <= when)

    def yearly_income(self, when: date) -> float:
        """Projected annual dividend income: units held x yearly dividend."""
        if not self._quotes:
            return 0.0
        units = self._position.quantity_on(when) * self._quotes.split_factor(when)
        return units * self.yearly_per_share(when)

    @staticmethod
    def _without_duplicates(dividends: dict[date, float]) -> dict[date, float]:
        """Yahoo sometimes lists one payment twice, a few days apart."""
        result = dict(dividends)
        for earlier, later in pairwise(sorted(dividends)):
            same_amount = abs(dividends[later] / dividends[earlier] - 1) < 0.05
            if later - earlier <= timedelta(days=7) and same_amount:
                result.pop(earlier, None)
        return result

    def _ex_date_of(self, receipt: Dividend) -> date | None:
        candidates = [
            ex for ex in self._per_share
            if timedelta(0) <= receipt.date - ex <= self._MAX_PAYMENT_DELAY
        ]
        return max(candidates, default=None)

    def _receipt_scale(self, matched: list[Dividend]) -> float:
        received: dict[date, float] = defaultdict(float)
        for receipt in matched:  # one payment can arrive at several brokers
            received[receipt.ex_date] += receipt.gross_eur
        ratios = []
        for ex, gross in received.items():
            expected = self._units_on_ex_date(ex) * self._per_share[ex] * self._rate(ex)
            if expected > 0:
                ratios.append(gross / expected)
        scale = median(ratios) if ratios else 1.0
        return 1.0 if 0.8 < scale < 1.25 else scale

    def _rate(self, when: date) -> float:
        return self._fx.rate(self._quotes.currency, when)

    def _units_on_ex_date(self, ex: date) -> float:
        """Units entitled to a dividend, expressed in today's units."""
        held = self._position.quantity_on(ex - _DAY)
        return held * self._quotes.split_factor(ex - _DAY)

    def _share_eur(self, ex: date) -> float:
        return self._per_share[ex] * self._scale * self._rate(ex)

    def _announced(self) -> list[Dividend]:
        next_ex = self._parse(self._profile.ex_dividend_date)
        next_payment = self._parse(self._profile.dividend_date)
        result = []
        for ex in self._per_share:
            payment = next_payment if ex == next_ex and next_payment else ex + self._delay
            if payment > self._statement_end and ex not in self._settled:
                result.append(
                    self._expected(ex, self._share_eur(ex), "announced", payment, self._units_on_ex_date(ex))
                )
        if next_ex and next_ex > self._today and self._per_share:
            # Yahoo gives the date but not the amount: use last year's payment.
            similar = min(self._per_share, key=lambda ex: abs(ex + _YEAR - next_ex))
            payment = next_payment if next_payment and next_payment >= next_ex else None
            result.append(self._expected(next_ex, self._share_eur(similar), "announced", payment))
        return result

    def _expected(
        self, ex: date, per_share: float, status: str,
        payment: date | None = None, units: float | None = None,
    ) -> Dividend:
        gross = (self._position.quantity if units is None else units) * per_share
        return Dividend(
            date=payment or ex + self._delay, isin=self._position.isin, gross_eur=gross,
            tax_eur=gross * self.tax_rate, status=status, ex_date=ex,
        )

    @staticmethod
    def _parse(text: str) -> date | None:
        try:
            return date.fromisoformat(text)
        except ValueError:
            return None
