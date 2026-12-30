import unittest
from datetime import date, timedelta

from portfolio.accounting.position import Position
from portfolio.accounting.timeline import Timeline
from portfolio.market.fx import FxRates
from portfolio.models import Quotes, Trade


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
