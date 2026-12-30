"""Reads Saxo's transaction export (Transactions_<client>_<from>_<to>.xlsx)."""

from __future__ import annotations

import re
from collections import defaultdict
from datetime import date, datetime
from pathlib import Path
from typing import Any

import openpyxl

from portfolio.accounting.statement import Statement
from portfolio.brokers.base import StatementReader
from portfolio.models import Mutation, MutationType as T

Row = dict[str, Any]

# Saxo's "Amount Type" of a booking; first match wins.
_BOOKING_TYPES = [
    ("voorheffing", T.DIVIDEND_TAX),
    ("dividend", T.DIVIDEND),
    ("geldoverboeking", T.DEPOSIT),
    ("service fee", T.SERVICE_FEE),
    ("commissie", T.TRANSACTION_COSTS),
    ("commission", T.TRANSACTION_COSTS),
    ("belasting", T.TRANSACTION_TAX),
    ("stamp duty", T.TRANSACTION_TAX),
    ("rente", T.INTEREST),
    ("interest", T.INTEREST),
]
_TRADE_VALUES = ("aandeelbedrag", "verhandelde waarde")
_END_DATE = re.compile(r"(\d{4}-\d{2}-\d{2})$")


class SaxoReader(StatementReader):
    """Combines the workbook's sheet of trades (units, price) with its sheet of
    bookings (settled cash, dividends split into gross and tax)."""

    broker = "Saxo"
    pattern = "Transactions_*.xlsx"
    instructions = (
        "Transactions_....xlsx: in Saxo, open the transactions overview, "
        "choose the full period and export it to Excel"
    )

    def read(self, paths: list[Path]) -> Statement:
        """Exports may overlap: every booking and trade counts once."""
        self._notes: list[str] = []
        bookings: dict[str, Row] = {}
        trades: dict[str, Row] = {}
        pending: list[Row] = []
        paths = sorted(paths, key=self._end_date)
        for path in paths:
            booking_rows, trade_rows = self._load(path)
            bookings |= {row["Booking Id"]: row for row in booking_rows}
            trades |= {row["Transactie-ID"]: row for row in trade_rows if row["Bk Record Id"]}
            pending = [row for row in trade_rows if not row["Bk Record Id"]]
        settled_orders = {row["Order-ID"] for row in trades.values()}
        pending = [row for row in pending if row["Order-ID"] not in settled_orders]

        mutations = self._trade_mutations([*trades.values(), *pending], bookings.values())
        mutations += [m for row in bookings.values() if (m := self._booking_mutation(row))]
        if not mutations:
            raise ValueError(f"{paths[-1].name} contains no transactions.")
        mutations.sort(key=lambda m: (m.date, m.time))
        return Statement(mutations, {self.broker: self._end_date(paths[-1])}, self._notes)

    @staticmethod
    def _end_date(path: Path) -> date:
        match = _END_DATE.search(path.stem)
        if match:
            return date.fromisoformat(match.group(1))
        return date.fromtimestamp(path.stat().st_mtime)

    @staticmethod
    def _load(path: Path) -> tuple[list[Row], list[Row]]:
        """The booking rows and the trade rows, recognised by their columns."""
        found: dict[str, list[Row]] = {}
        workbook = openpyxl.load_workbook(path, data_only=True)
        for sheet in workbook:
            header, *lines = sheet.iter_rows(values_only=True)
            names = [str(name or "").replace("\xa0", " ").strip() for name in header]
            rows = [
                {name: "" if value is None else value for name, value in zip(names, line)}
                for line in lines
            ]
            for column in ("Amount Type", "Trade Event Type"):
                if column in names:
                    found[column] = rows
        if len(found) < 2:
            raise ValueError(
                f"{path.name} does not look like a Dutch Saxo transaction export with its "
                "'Bookings' and '_Transacties' sheets."
            )
        return found["Amount Type"], found["Trade Event Type"]

    def _trade_mutations(self, trades: list[Row], bookings: Any) -> list[Mutation]:
        settled: dict[str, float] = defaultdict(float)
        for booking in bookings:
            if self._is_trade_value(booking):
                settled[booking["Transactie-ID"]] += booking["Boekingsbedrag"]
        # Orders of today are listed without ISIN; earlier trades have it.
        isins = {t["Instrumentsymbool"]: t["Instrument ISIN"] for t in trades if t["Instrument ISIN"]}

        result = []
        for trade in trades:
            action = str(trade["Acties"])
            isin = trade["Instrument ISIN"] or isins.get(trade["Instrumentsymbool"], "")
            is_sale = action.lower().startswith("verkoop")
            if not isin or not (is_sale or action.lower().startswith("koop")):
                self._notes.append(f"Saxo: skipped '{action.strip()}' of {trade['Instrument']}.")
                continue
            value = abs(trade["Verhandelde waarde"])
            executed: datetime = trade["Uitvoeringsdatum transactie"]
            result.append(
                Mutation(
                    broker=self.broker,
                    date=executed.date(),
                    time=f"{executed:%H:%M}",
                    description=action.strip(),
                    type=T.SELL if is_sale else T.BUY,
                    quantity=abs(trade["Traded Quantity"]),
                    order_id=trade["Transactie-ID"],
                    product=trade["Instrument"],
                    isin=isin,
                    amount=settled.get(trade["Transactie-ID"], value if is_sale else -value),
                    currency=self._account_currency(trade),
                )
            )
        return result

    def _booking_mutation(self, row: Row) -> Mutation | None:
        if self._is_trade_value(row) or not row["Boekingsbedrag"]:
            return None
        kind = str(row["Amount Type"]).lower()
        mutation_type = next((t for keyword, t in _BOOKING_TYPES if keyword in kind), T.OTHER)
        if mutation_type is T.OTHER:
            self._notes.append(f"Saxo: unknown booking type '{row['Amount Type']}', counted as other costs or income.")
        return Mutation(
            broker=self.broker,
            date=row["Boekingsdatum"].date(),
            time="",
            description=str(row["Acties"]),
            type=mutation_type,
            order_id=row["Transactie-ID"],
            event_id=row["Corporate action-Id"],
            product=row["Instrument"],
            isin=row["Instrument ISIN"],
            amount=row["Boekingsbedrag"],
            currency=self._account_currency(row),
        )

    @staticmethod
    def _is_trade_value(row: Row) -> bool:
        return str(row["Amount Type"]).lower().startswith(_TRADE_VALUES)

    @staticmethod
    def _account_currency(row: Row) -> str:
        """The account number ends with its currency, as in 12345/678EUR."""
        return str(row["Rekening-ID"])[-3:].upper()
