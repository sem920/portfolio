"""Invented DEGIRO statements for the tests."""

import tempfile
from pathlib import Path

from portfolio.accounting.statement import Statement
from portfolio.brokers.degiro import DegiroReader

HEADER = "Datum,Tijd,Valutadatum,Product,ISIN,Omschrijving,FX,Mutatie,,Saldo,,Order Id"


def statement(*lines: str) -> Statement:
    """Reads DEGIRO lines, given oldest first; the export has the newest first."""
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "Account.csv"
        path.write_text("\n".join([HEADER, *reversed(lines)]), encoding="utf-8")
        return DegiroReader().read([path])


def row(day, product, isin, text, currency="", amount="", balance="", order="", fx=""):
    return f'{day},10:00,{day},{product},{isin},"{text}","{fx}",{currency},"{amount}",{currency},"{balance}",{order}'
