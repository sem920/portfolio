"""Run with: python -m unittest discover tests"""

import sys
import tempfile
import unittest
from dataclasses import replace
from datetime import date, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

import openpyxl
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from degiro.degiro_reader import DegiroReader
from degiro.dividends import DividendOutlook
from degiro.fx import FxRates
from degiro.market import YahooMarket, without_spikes
from degiro.models import Dividend, Quotes, SecurityProfile, Trade
from degiro.portfolio import Position
from degiro.saxo_reader import SaxoReader
from degiro.statement import Statement
from degiro.timeline import Timeline
from degiro.trades import TradeBook

HEADER = "Datum,Tijd,Valutadatum,Product,ISIN,Omschrijving,FX,Mutatie,,Saldo,,Order Id"


def statement(*lines: str) -> Statement:
    """Lines in chronological order; DEGIRO exports them newest first."""
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "Account.csv"
        path.write_text("\n".join([HEADER, *reversed(lines)]), encoding="utf-8")
        return DegiroReader().read([path])


def row(day, product, isin, text, currency="", amount="", balance="", order="", fx=""):
    return f'{day},10:00,{day},{product},{isin},"{text}","{fx}",{currency},"{amount}",{currency},"{balance}",{order}'


class StatementTest(unittest.TestCase):
    def test_balance_matches_and_internal_moves_are_ignored(self):
        account = statement(
            row("02-01-2025", "", "", "iDEAL Deposit", "EUR", "1.000,00", "1000,00"),
            row("03-01-2025", "", "", "Degiro Cash Sweep Transfer", "EUR", "-1.000,00", "0,00"),
            row("06-01-2025", "", "", "Flatex Interest Income", "EUR", "1,50", "1001,50"),
        )
        self.assertEqual(account.balance_differences(), {})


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


class CombinedTest(unittest.TestCase):
    def test_security_at_two_brokers_is_one_position(self):
        degiro = statement(row("02-01-2025", "ETF", "IE1", "Koop 10 @ 20 EUR", "EUR", "-200,00", "", "a"))
        saxo = Statement([replace(m, broker="Saxo") for m in degiro.mutations], {"Saxo": date(2025, 2, 1)})
        trades = TradeBook(Statement.combine([degiro, saxo]), FxRates({})).by_isin()["IE1"]
        position = Position(trades, None, FxRates({}), Timeline(date(2025, 1, 2), date(2025, 2, 3)))
        self.assertEqual({t.broker for t in trades}, {"DEGIRO", "Saxo"})
        self.assertAlmostEqual(position.quantity, 20)
        self.assertAlmostEqual(position.results[-1].cost_basis, 400)


class MissingExportTest(unittest.TestCase):
    def test_degiro_export_in_another_language_is_refused(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "Account.csv"
            path.write_text("Date,Time\n02-01-2025,10:00,02-01-2025,ACME,US1,Buy 10 @ 12.5 USD\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "Dutch"):
                DegiroReader().read([path])

    def test_wrong_degiro_export_is_explained(self):
        with tempfile.TemporaryDirectory() as folder:
            self.assertEqual(DegiroReader().warning(Path(folder)), "")
            (Path(folder) / "Transactions.csv").touch()
            self.assertEqual(DegiroReader().find(Path(folder)), [])
            self.assertIn("Rekeningoverzicht", DegiroReader().warning(Path(folder)))


class TradeBookTest(unittest.TestCase):
    FX = FxRates({"USD": Quotes("EURUSD=X", "USD", closes={date(2025, 1, 1): 1.25}),
                  "NOK": Quotes("EURNOK=X", "NOK", closes={date(2025, 1, 1): 10.0})})

    def test_foreign_order_uses_degiro_conversion(self):
        book = TradeBook(statement(
            row("02-01-2025", "ACME", "US1", "Koop 10 @ 12,5 USD", "USD", "-125,00", "", "a"),
            row("02-01-2025", "ACME", "US1", "Valuta Creditering", "USD", "125,00", "", "a", "1,2000"),
            row("02-01-2025", "ACME", "US1", "Valuta Debitering", "EUR", "-104,17", "", "a"),
            row("02-01-2025", "ACME", "US1", "DEGIRO Transactiekosten en/of kosten van derden", "EUR", "-2,00", "", "a"),
        ), self.FX)
        self.assertAlmostEqual(book.trades[0].value_eur, 104.17)
        self.assertAlmostEqual(book.costs[0].amount_eur, 2.0)

    def test_foreign_order_without_conversion_uses_market_rate(self):
        book = TradeBook(statement(
            row("02-01-2025", "ACME", "US1", "Koop 10 @ 12,5 USD", "USD", "-125,00", "", "a"),
        ), self.FX)
        self.assertAlmostEqual(book.trades[0].value_eur, 100.0)

    def test_split_with_new_isin_keeps_one_position_and_its_cost(self):
        book = TradeBook(statement(
            row("02-01-2025", "ACME", "NO1", "Koop 10 @ 1.000 NOK", "NO", "-10.000,00", "", "a"),
            row("03-06-2025", "ACME", "NO1", "SPLIT AANPASSING: 10 ACME @ 1.500 NOK (NO1)", "NO", "15000,00"),
            row("03-06-2025", "ACME", "NO2", "SPLIT AANPASSING: 50 ACME @ 300 NOK (NO2)", "NO", "-15000,00"),
        ), self.FX)
        trades = book.by_isin()
        self.assertEqual(list(trades), ["NO2"])
        position = Position(trades["NO2"], None, self.FX, Timeline(date(2025, 1, 2), date(2025, 7, 1)))
        self.assertAlmostEqual(position.quantity, 50)
        self.assertAlmostEqual(position.results[-1].cost_basis, 1000)

    def test_same_units_leaving_and_returning_change_nothing(self):
        book = TradeBook(statement(
            row("02-01-2025", "ETF", "IE1", "Koop 2 @ 20 EUR", "EUR", "-40,00", "", "a"),
            row("26-02-2025", "ETF", "IE1", "DELISTING: Verkoop 2 @ 0 EUR", "EUR", "0,00"),
            row("04-03-2025", "ETF", "IE1", "DELISTING: Koop 2 @ 0 EUR", "EUR", "0,00"),
        ), self.FX)
        self.assertEqual(len(book.trades), 1)

    def test_reversed_dividend_is_netted(self):
        book = TradeBook(statement(
            row("02-01-2025", "ACME", "IT1", "Dividend", "EUR", "40,00"),
            row("02-01-2025", "ACME", "IT1", "Dividend", "EUR", "-40,00"),
            row("02-01-2025", "ACME", "IT1", "Dividend", "EUR", "40,00"),
            row("02-01-2025", "ACME", "IT1", "Dividendbelasting", "EUR", "-10,00"),
        ), self.FX)
        self.assertEqual([(d.gross_eur, d.tax_eur) for d in book.dividends], [(40.0, 10.0)])


class PositionTest(unittest.TestCase):
    TIMELINE = Timeline(date(2025, 1, 2), date(2025, 3, 3))

    @staticmethod
    def trade(day, units, value):
        return Trade(day, "10:00", "X", "X", "buy" if units > 0 else "sell", units, value)

    def test_average_cost_and_realized_result(self):
        position = Position(
            [self.trade(date(2025, 1, 2), 10, 100), self.trade(date(2025, 1, 3), 10, 200),
             self.trade(date(2025, 1, 6), -5, 100)], None, FxRates({}), self.TIMELINE)
        self.assertAlmostEqual(position.results[-1].realized, 25)
        self.assertAlmostEqual(position.results[-1].cost_basis, 225)

    def test_short_position_is_a_liability(self):
        position = Position([self.trade(date(2025, 1, 2), -10, 100)], None, FxRates({}), self.TIMELINE)
        self.assertAlmostEqual(position.worth[-1], -100)

    def test_yahoo_prices_are_unadjusted_for_later_splits(self):
        days = [date(2025, 1, 1) + timedelta(days=n) for n in range(60)]
        quotes = Quotes("X", closes={d: 10.0 for d in days}, splits={date(2025, 2, 3): 5.0})
        position = Position([self.trade(date(2025, 1, 2), 1, 50)], quotes, FxRates({}), self.TIMELINE)
        self.assertAlmostEqual(position.worth[1], 50)

    def test_prices_of_the_wrong_listing_are_rejected(self):
        quotes = Quotes("X", closes={date(2025, 1, 1): 400.0})
        position = Position([self.trade(date(2025, 1, 2), 1, 50)], quotes, FxRates({}), self.TIMELINE)
        self.assertFalse(position.prices.is_live)
        self.assertAlmostEqual(position.worth[-1], 50)


class DividendTest(unittest.TestCase):
    def test_forecast_follows_past_receipts(self):
        today = date(2025, 12, 1)
        closes = {date(2025, 1, 1) + timedelta(days=n): 50.0 for n in range(330)}
        # Yahoo reports 100 (pence) where 1.00 was really paid.
        quotes = Quotes("X", closes=closes, dividends={date(2025, 5, 1): 100.0})
        trade = Trade(date(2025, 1, 2), "10:00", "X", "X", "buy", 10, 500)
        position = Position([trade], quotes, FxRates({}), Timeline(date(2025, 1, 2), today))
        receipt = Dividend(date(2025, 5, 15), "X", gross_eur=10.0, tax_eur=1.5)
        outlook = DividendOutlook(position, [receipt], SecurityProfile(), FxRates({}), today, today)
        (expected,) = outlook.upcoming()
        self.assertEqual(expected.date, date(2026, 5, 15))
        self.assertAlmostEqual(expected.gross_eur, 10.0)
        self.assertAlmostEqual(expected.tax_eur, 1.5)


class TotalReturnTest(unittest.TestCase):
    def test_dividends_are_reinvested_on_the_ex_date(self):
        days = [date(2026, 3, n) for n in (2, 3, 4)]
        quotes = Quotes("A", closes=dict(zip(days, (100.0, 95.0, 104.5))), dividends={days[0]: 9.0, days[1]: 5.0})
        levels = list(quotes.total_return().values())
        self.assertAlmostEqual(levels[1], 100.0)  # the fall is exactly the dividend
        self.assertAlmostEqual(levels[2], 110.0)


class MarketTest(unittest.TestCase):
    def test_one_day_price_errors_are_dropped_but_real_moves_stay(self):
        days = [date(2026, 12, n) for n in (17, 18, 21, 22, 23)]
        glitch = dict(zip(days, (1390.0, 1384.4, 1674.7, 1419.7, 1432.6)))
        self.assertEqual(sorted(glitch.keys() - without_spikes(glitch).keys()), [date(2026, 12, 21)])
        crash = dict(zip(days, (79.0, 79.3, 64.4, 62.6, 63.0)))
        self.assertEqual(without_spikes(crash), crash)

    def test_pence_are_converted_to_pounds(self):
        frame = pd.DataFrame(
            {"Close": [3800.0, None], "Dividends": [30.0, 0.0], "Stock Splits": [0.0, 0.0]},
            index=pd.to_datetime(["2025-01-02", "2025-01-03"]).tz_localize("Europe/London"),
        )
        with tempfile.TemporaryDirectory() as folder, patch("degiro.market.yf.Ticker") as ticker:
            ticker.return_value.history.return_value = frame
            ticker.return_value.get_history_metadata.return_value = {"currency": "GBp", "exchangeName": "LSE"}
            quotes = YahooMarket(Path(folder) / "cache.json").quotes(["SHEL.L"], date(2025, 1, 1))["SHEL.L"]
        self.assertEqual((quotes.currency, quotes.closes), ("GBP", {date(2025, 1, 2): 38.0}))
        self.assertEqual(quotes.dividends, {date(2025, 1, 2): 0.3})


if __name__ == "__main__":
    unittest.main()
