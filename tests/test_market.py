import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

import pandas as pd

from portfolio.market.yahoo import YahooMarket, without_spikes
from portfolio.models import Quotes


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
        with tempfile.TemporaryDirectory() as folder, patch("portfolio.market.yahoo.yf.Ticker") as ticker:
            ticker.return_value.history.return_value = frame
            ticker.return_value.get_history_metadata.return_value = {"currency": "GBp", "exchangeName": "LSE"}
            quotes = YahooMarket(Path(folder) / "cache.json").quotes(["SHEL.L"], date(2025, 1, 1))["SHEL.L"]
        self.assertEqual((quotes.currency, quotes.closes), ("GBP", {date(2025, 1, 2): 38.0}))
        self.assertEqual(quotes.dividends, {date(2025, 1, 2): 0.3})
