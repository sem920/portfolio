"""Turns statement lines into trades, costs and received dividends."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import timedelta

from portfolio.accounting.statement import Statement
from portfolio.market.fx import FxRates
from portfolio.models import CashEvent, Dividend, Mutation, MutationType as T, Trade

COST_CATEGORIES = {
    T.TRANSACTION_COSTS: "Transaction fees",
    T.CONNECTION_COSTS: "Exchange connection",
    T.TRANSACTION_TAX: "Transaction tax",
    T.EXTERNAL_COSTS: "Third-party fees",
    T.SERVICE_FEE: "Service fee",
    T.INTEREST: "Interest",
    T.CASH_SETTLEMENT: "Other",
    T.OTHER: "Other",
}


@dataclass
class _Leg:
    """One share movement of a corporate action."""

    mutation: Mutation
    quantity: float  # signed

    @property
    def action(self) -> str:
        return self.mutation.description.split(":")[0].strip().upper()

    @property
    def amount(self) -> float:
        return abs(self.mutation.amount or 0.0)


class CorporateActions:
    """Pairs the sell and buy legs a broker books for splits and ISIN changes.

    A pair becomes one "adjust" trade and an alias old ISIN -> new ISIN, so a
    position keeps its cost basis. Legs without a partner (spin-offs, option
    expirations, knock-outs) remain ordinary trades."""

    _TRANSFER_WINDOW = timedelta(days=30)

    def __init__(self, mutations: list[Mutation], fx: FxRates) -> None:
        self._fx = fx
        self.aliases: dict[str, str] = {}
        self.trades: list[Trade] = []

        legs = [leg for leg in map(self._to_leg, mutations) if leg.quantity]
        sells = [leg for leg in legs if leg.quantity < 0]
        buys = [leg for leg in legs if leg.quantity > 0]
        for sell in sells:
            if partner := self._find_transfer(sell, buys):
                buys.remove(partner)
            elif partner := self._find_replacement(sell, buys):
                buys.remove(partner)
                self._link(sell, partner)
            else:
                self.trades.append(self._plain_trade(sell))
        self.trades += [self._plain_trade(buy) for buy in buys]

    def current_isin(self, isin: str) -> str:
        seen = set()
        while isin in self.aliases and isin not in seen:
            seen.add(isin)
            isin = self.aliases[isin]
        return isin

    @staticmethod
    def _to_leg(mutation: Mutation) -> _Leg:
        if mutation.type is T.SPLIT:  # units received are booked as a debit
            sells = (mutation.amount or 0.0) >= 0
        else:
            sells = mutation.type is T.CORPORATE_SELL
        return _Leg(mutation, -mutation.quantity if sells else mutation.quantity)

    def _find_transfer(self, sell: _Leg, buys: list[_Leg]) -> _Leg | None:
        """The same units leaving and returning at price 0: nothing happened."""
        return next(
            (
                buy for buy in buys
                if buy.mutation.isin == sell.mutation.isin
                and buy.quantity == -sell.quantity
                and not buy.amount and not sell.amount
                and abs(buy.mutation.date - sell.mutation.date) <= self._TRANSFER_WINDOW
            ),
            None,
        )

    @staticmethod
    def _find_replacement(sell: _Leg, buys: list[_Leg]) -> _Leg | None:
        candidates = [
            buy for buy in buys
            if buy.mutation.date == sell.mutation.date and buy.action == sell.action
        ]
        return min(
            candidates,
            key=lambda buy: (abs(buy.amount - sell.amount), abs(buy.quantity + sell.quantity)),
            default=None,
        )

    def _link(self, sell: _Leg, buy: _Leg) -> None:
        old, new = sell.mutation, buy.mutation
        if old.isin != new.isin:
            self.aliases[old.isin] = new.isin
        ratio = buy.quantity / -sell.quantity
        self.trades.append(
            Trade(
                date=new.date, time=new.time, isin=new.isin, name=new.product, kind="adjust",
                quantity=buy.quantity + sell.quantity, currency=new.currency, ratio=ratio,
                broker=new.broker,
                label=f"{sell.action.capitalize()}: {-sell.quantity:g} → {buy.quantity:g}",
            )
        )

    def _plain_trade(self, leg: _Leg) -> Trade:
        mutation = leg.mutation
        return Trade(
            date=mutation.date, time=mutation.time, isin=mutation.isin, name=mutation.product,
            kind="buy" if leg.quantity > 0 else "sell", quantity=leg.quantity,
            value_eur=self._fx.to_eur(leg.amount, mutation.currency, mutation.date),
            price=leg.amount / abs(leg.quantity), currency=mutation.currency,
            label=leg.action.capitalize(), broker=mutation.broker,
        )


class TradeBook:
    """All position-related events of the statement, converted to EUR."""

    def __init__(self, statement: Statement, fx: FxRates) -> None:
        self._statement = statement
        self._fx = fx
        self._corporate = CorporateActions(
            statement.of_type(T.CORPORATE_BUY, T.CORPORATE_SELL, T.SPLIT), fx
        )
        self.trades = self._build_trades()
        self.costs = self._build_costs()
        self.dividends = self._build_dividends()

    def by_isin(self) -> dict[str, list[Trade]]:
        grouped: dict[str, list[Trade]] = defaultdict(list)
        for trade in self.trades:
            grouped[trade.isin].append(trade)
        return dict(grouped)

    def _build_trades(self) -> list[Trade]:
        orders: dict[tuple, list[Mutation]] = defaultdict(list)
        for position, mutation in enumerate(self._statement.mutations):
            if mutation.order_id or mutation.type in (T.BUY, T.SELL):
                orders[(mutation.broker, mutation.order_id or position, mutation.date)].append(mutation)

        trades = [trade for legs in orders.values() if (trade := self._order_to_trade(legs))]
        trades += self._corporate.trades
        for trade in trades:
            trade.isin = self._corporate.current_isin(trade.isin)
        return sorted(trades, key=lambda trade: (trade.date, trade.time))

    def _order_to_trade(self, legs: list[Mutation]) -> Trade | None:
        fills = [leg for leg in legs if leg.type in (T.BUY, T.SELL)]
        if not fills:
            return None
        quantity = sum(fill.quantity * (1 if fill.type is T.BUY else -1) for fill in fills)
        if not quantity:
            return None
        first = fills[0]
        value = sum(fill.amount or 0.0 for fill in fills)
        return Trade(
            date=first.date, time=first.time, isin=first.isin, name=first.product,
            kind="buy" if quantity > 0 else "sell", quantity=quantity,
            value_eur=abs(self._order_value_eur(legs, value, first)),
            price=abs(value / quantity), currency=first.currency, broker=first.broker,
        )

    def _order_value_eur(self, legs: list[Mutation], value: float, fill: Mutation) -> float:
        """Use the broker's own currency conversion when it covers the whole order."""
        if fill.currency == "EUR":
            return value
        conversions = [leg for leg in legs if leg.type is T.FX and leg.amount]
        foreign = sum(leg.amount for leg in conversions if leg.currency == fill.currency)
        if conversions and abs(foreign + value) <= 0.01 * abs(value):
            return sum(leg.amount for leg in conversions if leg.currency == "EUR")
        return self._fx.to_eur(value, fill.currency, fill.date)

    def _build_costs(self) -> list[CashEvent]:
        return [
            CashEvent(
                date=m.date,
                isin=self._corporate.current_isin(m.isin),
                category=COST_CATEGORIES[m.type],
                amount_eur=-self._fx.to_eur(m.amount, m.currency, m.date),
                label=m.description,
                broker=m.broker,
            )
            for m in self._statement.of_type(*COST_CATEGORIES)
            if m.amount
        ]

    def _build_dividends(self) -> list[Dividend]:
        """Net per payment: brokers often book, reverse and re-book a dividend.
        DEGIRO does so within a day; Saxo gives all corrections one event id."""
        payments: dict[tuple, Dividend] = {}
        for m in self._statement.of_type(T.DIVIDEND, T.DIVIDEND_TAX, T.CAPITAL_RETURN):
            if m.amount:
                isin = self._corporate.current_isin(m.isin)
                payment = payments.setdefault(
                    (m.broker, m.event_id or m.date, isin),
                    Dividend(m.date, isin, gross_eur=0.0, tax_eur=0.0, broker=m.broker),
                )
                payment.date = m.date
                amount = self._fx.to_eur(m.amount, m.currency, m.date)
                if m.type is T.DIVIDEND_TAX:
                    payment.tax_eur -= amount
                else:
                    payment.gross_eur += amount
        booked = [p for p in payments.values() if abs(p.gross_eur) > 0.004 or abs(p.tax_eur) > 0.004]
        return sorted(booked, key=lambda payment: (payment.date, payment.isin))
