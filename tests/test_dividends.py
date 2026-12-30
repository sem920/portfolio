import unittest
from datetime import date, timedelta

from portfolio.accounting.dividends import DividendOutlook
from portfolio.accounting.position import Position
from portfolio.accounting.timeline import Timeline
from portfolio.market.fx import FxRates
from portfolio.models import Dividend, Quotes, SecurityProfile, Trade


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
