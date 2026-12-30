"""Plain data objects shared by the rest of the package."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from enum import StrEnum
from math import prod


class MutationType(StrEnum):
    """What one statement line represents."""

    DEPOSIT = "deposit"
    TRANSFER = "transfer"
    CASH_SWEEP = "cash_sweep"
    RESERVATION = "reservation"
    BUY = "buy"
    SELL = "sell"
    CORPORATE_BUY = "corporate_buy"
    CORPORATE_SELL = "corporate_sell"
    SPLIT = "split"
    CASH_SETTLEMENT = "cash_settlement"
    CAPITAL_RETURN = "capital_return"
    TRANSACTION_COSTS = "transaction_costs"
    CONNECTION_COSTS = "connection_costs"
    EXTERNAL_COSTS = "external_costs"
    TRANSACTION_TAX = "transaction_tax"
    SERVICE_FEE = "service_fee"
    FX = "fx"
    DIVIDEND = "dividend"
    DIVIDEND_TAX = "dividend_tax"
    INTEREST = "interest"
    OTHER = "other"


@dataclass(frozen=True)
class Mutation:
    """One line of an account statement.

    Lines sharing an `order_id` belong to one trade; lines sharing an
    `event_id` to one dividend payment, including its corrections."""

    broker: str
    date: date
    time: str
    description: str
    type: MutationType
    quantity: float = 0.0
    order_id: str = ""
    event_id: str = ""
    product: str = ""
    isin: str = ""
    amount: float | None = None
    currency: str = ""
    balance: float | None = None
    balance_currency: str = ""


@dataclass
class Trade:
    """A change in the number of units held.

    `value_eur` is the traded amount excluding fees and always positive.
    `kind` is "buy", "sell" or "adjust"; an adjustment (split, ISIN change)
    moves units without moving money, `ratio` being new units per old unit."""

    date: date
    time: str
    isin: str
    name: str
    kind: str
    quantity: float
    value_eur: float = 0.0
    price: float = 0.0
    currency: str = "EUR"
    label: str = ""
    ratio: float = 1.0
    broker: str = ""

    @property
    def unit_eur(self) -> float:
        return self.value_eur / abs(self.quantity) if self.quantity else 0.0


@dataclass
class CashEvent:
    """Money that is not a trade: a cost (positive) or income (negative)."""

    date: date
    isin: str
    category: str
    amount_eur: float
    label: str
    broker: str = ""


@dataclass
class Dividend:
    """A received, announced or estimated dividend, in EUR."""

    date: date
    isin: str
    gross_eur: float
    tax_eur: float
    status: str = "received"
    ex_date: date | None = None
    broker: str = ""


@dataclass
class Quotes:
    """Daily closes and corporate events of one Yahoo ticker. Prices are in
    major units (pounds, not pence) and split-adjusted, as Yahoo serves them."""

    ticker: str
    currency: str = "EUR"
    exchange: str = ""
    closes: dict[date, float] = field(default_factory=dict)
    dividends: dict[date, float] = field(default_factory=dict)
    splits: dict[date, float] = field(default_factory=dict)

    def total_return(self) -> dict[date, float]:
        """Closes as if every dividend was reinvested in the same security."""
        units, result = 1.0, {}
        for day, close in sorted(self.closes.items()):
            if result:  # a dividend before the first close was not received
                units *= 1 + self.dividends.get(day, 0.0) / close
            result[day] = units * close
        return result

    def split_factor(self, since: date) -> float:
        """Units today that one unit held on `since` has become."""
        return prod(ratio for day, ratio in self.splits.items() if day > since)


@dataclass
class SecurityProfile:
    """Descriptive data of one Yahoo ticker."""

    name: str = ""
    quote_type: str = ""
    sector: str = ""
    industry: str = ""
    country: str = ""
    market_cap: float | None = None
    currency: str = ""
    sector_weights: dict[str, float] = field(default_factory=dict)
    ex_dividend_date: str = ""
    dividend_date: str = ""
    earnings_dates: list[str] = field(default_factory=list)
