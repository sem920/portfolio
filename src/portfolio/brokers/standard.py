"""Reads the standard CSV layout, for brokers without a reader of their own.

The layout is described in docs/brokers.md."""

from __future__ import annotations

import csv
from datetime import date, datetime
from pathlib import Path

from portfolio.accounting.statement import Statement
from portfolio.brokers.base import StatementReader
from portfolio.models import Mutation, MutationType as T

_REQUIRED = {"date", "type", "amount"}
_BUYS = {T.BUY, T.CORPORATE_BUY}
_SELLS = {T.SELL, T.CORPORATE_SELL}
# Both halves of a corporate action need the same description to be paired.
_DESCRIPTIONS = dict.fromkeys((T.CORPORATE_BUY, T.CORPORATE_SELL), "Corporate action")
_NEEDS_ISIN = _BUYS | _SELLS | {T.DIVIDEND, T.DIVIDEND_TAX}


class StandardReader(StatementReader):
    """Every file is one broker, named after the file."""

    broker = "Other"
    pattern = "*.csv"
    instructions = "<Broker name>.csv: any other broker, in the standard layout of docs/brokers.md"

    def statements(self, data: Path) -> dict[str, Statement]:
        return {path.stem: self.read([path]) for path in self.find(data)}

    def read(self, paths: list[Path]) -> Statement:
        (path,) = paths
        mutations = []
        with path.open(encoding="utf-8-sig", newline="") as file:
            delimiter = ";" if ";" in file.readline() else ","  # Dutch Excel writes semicolons
            file.seek(0)
            rows = csv.DictReader(file, delimiter=delimiter)
            if missing := _REQUIRED - set(rows.fieldnames or ()):
                raise ValueError(f"{path.name} has no column {', '.join(sorted(missing))}.")
            for row in rows:
                try:
                    mutations.append(self._mutation(path.stem, row))
                except ValueError as error:
                    raise ValueError(f"{path.name}, line {rows.line_num}: {error}") from error
        if not mutations:
            raise ValueError(f"{path.name} contains no transactions.")
        return Statement(mutations, {path.stem: max(m.date for m in mutations)})

    def _mutation(self, broker: str, row: dict[str, str | None]) -> Mutation:
        def text(column: str) -> str:
            return (row.get(column) or "").strip()

        kind = text("type").lower()
        if kind not in T:
            raise ValueError(f"unknown type '{kind}'; choose from {', '.join(T)}")
        kind = T(kind)
        quantity = self._number(text("quantity") or "0")
        amount = self._number(text("amount"))
        if kind in _NEEDS_ISIN and not text("isin"):
            raise ValueError(f"a {kind} needs an isin")
        if kind in _BUYS | _SELLS and quantity <= 0:
            raise ValueError(f"a {kind} needs a positive quantity")
        if (kind in _BUYS and amount > 0) or (kind in _SELLS and amount < 0):
            raise ValueError(f"the amount of a {kind} has the wrong sign: money you pay is negative")
        return Mutation(
            broker=broker,
            date=self._date(text("date")),
            time="",
            description=text("description") or _DESCRIPTIONS.get(kind, kind.replace("_", " ").capitalize()),
            type=kind,
            quantity=quantity,
            product=text("name") or text("isin"),
            isin=text("isin"),
            amount=amount,
            currency=text("currency").upper() or "EUR",
        )

    @staticmethod
    def _number(text: str) -> float:
        return float(text.replace(",", "."))

    @staticmethod
    def _date(text: str) -> date:
        """2026-12-30, or 30-12-2026 as Dutch Excel rewrites it."""
        return datetime.strptime(text, "%Y-%m-%d" if text[4:5] == "-" else "%d-%m-%Y").date()
