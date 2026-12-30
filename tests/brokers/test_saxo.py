import tempfile
import unittest
from datetime import date, datetime
from pathlib import Path

import openpyxl

from portfolio.accounting.trades import TradeBook
from portfolio.brokers.saxo import SaxoReader
from portfolio.market.fx import FxRates


class SaxoTest(unittest.TestCase):
    TRADES = ["Rekening-ID", "Transactie-ID", "Bk\xa0Record\xa0Id", "Order-ID", "Acties", "Trade\xa0Event\xa0Type",
              "Uitvoeringsdatum transactie", "Traded\xa0Quantity", "Verhandelde waarde", "Instrument",
              "Instrumentsymbool", "Instrument ISIN"]
    BOOKINGS = ["Rekening-ID", "Transactie-ID", "Booking\xa0Id", "Corporate action-Id", "Acties", "Amount Type",
                "Boekingsbedrag", "Boekingsdatum", "Instrument", "Instrument ISIN"]
    SETTLED = ["1EUR", "t1", 11, "o1", "Koop 8 @ 25.00 EUR", "Gekocht", datetime(2026, 7, 28, 10, 16),
               8, -200, "Fund", "F:xams", "IE1"]
    PENDING = ["1EUR", "o2", None, "o2", "Koop 2 @ 27.00 ", "Gekocht", datetime(2026, 12, 28, 10, 16),
               2, 54, "Fund", "F:xams", None]
    NOW_SETTLED = ["1EUR", "t2", 12, "o2", "Koop 2 @ 27.00 EUR", "Gekocht", datetime(2026, 12, 28, 10, 16),
                   2, -54.1, "Fund", "F:xams", "IE1"]

    @staticmethod
    def booking(number, kind, amount, day, isin=None, event=None, trade=None):
        return ["1EUR", trade, number, event, kind, kind, amount, day, "Fund", isin]

    def read(self, *exports):
        with tempfile.TemporaryDirectory() as folder:
            paths = []
            for end, trades, bookings in exports:
                workbook = openpyxl.Workbook()
                for sheet, header, rows in (
                    (workbook.active, self.TRADES, trades),
                    (workbook.create_sheet(), self.BOOKINGS, bookings),
                ):
                    for line in (header, *rows):
                        sheet.append(line)
                paths.append(Path(folder) / f"Transactions_1_2026-07-15_{end}.xlsx")
                workbook.save(paths[-1])
            return SaxoReader().read(paths)

    def test_overlapping_exports_count_once_and_pending_orders_settle(self):
        deposit = self.booking("b1", "Geldoverboeking", 500, datetime(2026, 7, 23))
        first = self.booking("b2", "Aandeelbedrag", -200, datetime(2026, 7, 28), "IE1", trade="t1")
        second = self.booking("b3", "Aandeelbedrag", -54.1, datetime(2026, 12, 28), "IE1", trade="t2")
        early = ("2026-12-28", [self.PENDING, self.SETTLED], [deposit, first])
        late = ("2026-12-30", [self.NOW_SETTLED, self.SETTLED], [deposit, first, second])

        before = TradeBook(self.read(early), FxRates({})).trades
        self.assertEqual([(t.isin, t.quantity, t.value_eur) for t in before], [("IE1", 8, 200), ("IE1", 2, 54)])

        both = self.read(early, late)
        after = TradeBook(both, FxRates({})).trades
        self.assertEqual([(t.quantity, t.value_eur) for t in after], [(8, 200), (2, 54.1)])
        self.assertAlmostEqual(sum(m.amount for m in both.cash_movements()), 245.9)
        self.assertEqual(both.ends, {"Saxo": date(2026, 12, 30)})

    def test_corrected_dividend_becomes_one_payment(self):
        gross, tax = "Corporate Actions - Cashdividenden", "Corporate actions - Voorheffing"
        book = TradeBook(self.read(("2026-12-28", [self.SETTLED], [
            self.booking("1", gross, 6, datetime(2026, 9, 30), "IE1", "e"),
            self.booking("2", tax, -1.5, datetime(2026, 9, 30), "IE1", "e"),
            self.booking("3", gross, -6, datetime(2026, 10, 1), "IE1", "e"),
            self.booking("4", tax, 1.5, datetime(2026, 10, 1), "IE1", "e"),
            self.booking("5", gross, 6, datetime(2026, 10, 2), "IE1", "e"),
        ])), FxRates({}))
        (payment,) = book.dividends
        self.assertEqual(payment.date, date(2026, 10, 2))
        self.assertAlmostEqual(payment.gross_eur, 6)
        self.assertAlmostEqual(payment.tax_eur, 0)
