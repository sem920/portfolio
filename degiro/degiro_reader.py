"""Reads DEGIRO's account statement (Account.csv)."""

from __future__ import annotations

import csv
import re
from collections.abc import Iterator
from datetime import datetime
from pathlib import Path

from degiro.models import Mutation, MutationType as T
from degiro.statement import Statement, StatementReader

# First match wins, so specific phrases come before the generic ones.
_KEYWORDS = [
    ("dividendbelasting", T.DIVIDEND_TAX),
    ("dividend", T.DIVIDEND),
    ("transactiebelasting", T.TRANSACTION_TAX),
    ("transaction tax", T.TRANSACTION_TAX),
    ("stamp duty", T.TRANSACTION_TAX),
    ("aansluitingskosten", T.CONNECTION_COSTS),
    ("externe kosten", T.EXTERNAL_COSTS),
    ("transactiekosten", T.TRANSACTION_COSTS),
    ("kosten van derden", T.TRANSACTION_COSTS),
    ("valuta debitering", T.FX),
    ("valuta creditering", T.FX),
    ("cash sweep", T.CASH_SWEEP),
    ("reservation", T.RESERVATION),
    ("ideal", T.DEPOSIT),
    ("storting", T.DEPOSIT),
    ("withdrawal", T.DEPOSIT),
    ("overboeking", T.TRANSFER),
    ("rente", T.INTEREST),
    ("interest", T.INTEREST),
    ("kapitaalsuitkering", T.CAPITAL_RETURN),
    ("contante verrekening", T.CASH_SETTLEMENT),
    ("split aanpassing", T.SPLIT),
]
_CORPORATE_MARKERS = (
    "fusie", "wijziging isin", "delisting", "productwijziging", "spin-off",
    "optie expiratie", "optie wijzigingen", "afwikkeling",
)
# DEGIRO writes the Norwegian krone as "NO".
_CURRENCY_ALIASES = {"NO": "NOK"}

_COLUMNS = (
    "date", "time", "value_date", "product", "isin", "description",
    "fx", "currency", "amount", "balance_currency", "balance", "order_id",
)
_QUANTITY = re.compile(r"(?:koop|verkoop|split aanpassing:)\s+([\d.,]+)\s", re.IGNORECASE)


def parse_number(text: str) -> float | None:
    """Parse a Dutch-formatted number: '1.234,56' -> 1234.56."""
    try:
        return float(text.strip().replace(".", "").replace(",", "."))
    except ValueError:
        return None


def parse_quantity(description: str) -> float:
    """Units in 'Koop 16 @ 923 DKK' or 'SPLIT AANPASSING: 35 Name @ ...'."""
    match = _QUANTITY.search(description)
    return (parse_number(match.group(1)) or 0.0) if match else 0.0


def classify(description: str) -> T:
    text = description.lower()
    for keyword, mutation_type in _KEYWORDS:
        if keyword in text:
            return mutation_type
    corporate = any(marker in text for marker in _CORPORATE_MARKERS)
    if "verkoop" in text:
        return T.CORPORATE_SELL if corporate else T.SELL
    if "koop" in text:
        return T.CORPORATE_BUY if corporate else T.BUY
    return T.OTHER


class DegiroReader(StatementReader):
    broker = "DEGIRO"
    pattern = "[Aa]ccount*.csv"
    instructions = (
        "Account.csv: in DEGIRO, open Inbox > Account statement (Rekeningoverzicht), "
        "choose the full period and export it as CSV"
    )

    def warning(self, folder: Path) -> str:
        if not any(folder.glob("[Tt]ransactions.csv")):
            return ""
        return (
            "DEGIRO is missing: Transactions.csv has no dividends, deposits or cash. Export the "
            "account statement (Rekeningoverzicht) instead, save it as Account.csv and press Refresh."
        )

    def read(self, paths: list[Path]) -> Statement:
        # DEGIRO lists the newest line first. Every export covers the full
        # period, so only the most recent file counts.
        newest = max(paths, key=lambda path: path.stat().st_mtime)
        mutations = list(self._mutations(newest))[::-1]
        if not mutations:
            raise ValueError(f"{newest.name} contains no transactions.")
        if not newest.read_text(encoding="utf-8-sig").startswith("Datum,"):
            raise ValueError(f"{newest.name} is not in Dutch. Set DEGIRO's language to Dutch and export it again.")
        return Statement(mutations, {self.broker: mutations[-1].date})

    def _mutations(self, path: Path) -> Iterator[Mutation]:
        with path.open(encoding="utf-8-sig", newline="") as file:
            for values in csv.reader(file):
                row = dict(zip(_COLUMNS, (value.strip() for value in values)))
                try:
                    when = datetime.strptime(row.get("date", ""), "%d-%m-%Y").date()
                except ValueError:
                    continue  # header, footer or blank line
                description = row.get("description", "")
                yield Mutation(
                    broker=self.broker,
                    date=when,
                    time=row.get("time", ""),
                    description=description,
                    type=classify(description),
                    quantity=parse_quantity(description),
                    order_id=row.get("order_id", ""),
                    product=row.get("product", ""),
                    isin=row.get("isin", ""),
                    amount=parse_number(row.get("amount", "")),
                    currency=self._currency(row.get("currency", "")),
                    balance=parse_number(row.get("balance", "")),
                    balance_currency=self._currency(row.get("balance_currency", "")),
                )

    @staticmethod
    def _currency(code: str) -> str:
        return _CURRENCY_ALIASES.get(code.upper(), code.upper())
