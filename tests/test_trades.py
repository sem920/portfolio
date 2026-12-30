import unittest
from dataclasses import replace
from datetime import date

from helpers import row, statement
from portfolio.accounting.position import Position
from portfolio.accounting.statement import Statement
from portfolio.accounting.timeline import Timeline
from portfolio.accounting.trades import TradeBook
from portfolio.market.fx import FxRates
from portfolio.models import Quotes


class CombinedTest(unittest.TestCase):
    def test_security_at_two_brokers_is_one_position(self):
        degiro = statement(row("02-01-2025", "ETF", "IE1", "Koop 10 @ 20 EUR", "EUR", "-200,00", "", "a"))
        saxo = Statement([replace(m, broker="Saxo") for m in degiro.mutations], {"Saxo": date(2025, 2, 1)})
        trades = TradeBook(Statement.combine([degiro, saxo]), FxRates({})).by_isin()["IE1"]
        position = Position(trades, None, FxRates({}), Timeline(date(2025, 1, 2), date(2025, 2, 3)))
        self.assertEqual({t.broker for t in trades}, {"DEGIRO", "Saxo"})
        self.assertAlmostEqual(position.quantity, 20)
        self.assertAlmostEqual(position.results[-1].cost_basis, 400)


class TradeBookTest(unittest.TestCase):
    FX = FxRates({"USD": Quotes("EURUSD=X", "USD", closes={date(2025, 1, 1): 1.25}),
                  "NOK": Quotes("EURNOK=X", "NOK", closes={date(2025, 1, 1): 10.0})})

    def test_foreign_order_uses_degiro_conversion(self):
        book = TradeBook(statement(
            row("02-01-2025", "ACME", "US1", "Koop 10 @ 12,5 USD", "USD", "-125,00", "", "a"),
            row("02-01-2025", "ACME", "US1", "Valuta Creditering", "USD", "125,00", "", "a", "1,2000"),
            row("02-01-2025", "ACME", "US1", "Valuta Debitering", "EUR", "-104,17", "", "a"),
            row("02-01-2025", "ACME", "US1", "DEGIRO Transactiekosten", "EUR", "-2,00", "", "a"),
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
