import tempfile
import unittest
from pathlib import Path

from helpers import row, statement
from portfolio.brokers.degiro import DegiroReader


class DegiroTest(unittest.TestCase):
    def test_balance_matches_and_internal_moves_are_ignored(self):
        account = statement(
            row("02-01-2025", "", "", "iDEAL Deposit", "EUR", "1.000,00", "1000,00"),
            row("03-01-2025", "", "", "Degiro Cash Sweep Transfer", "EUR", "-1.000,00", "0,00"),
            row("06-01-2025", "", "", "Flatex Interest Income", "EUR", "1,50", "1001,50"),
        )
        self.assertEqual(account.balance_differences(), {})

    def test_degiro_export_in_another_language_is_refused(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "Account.csv"
            path.write_text("Date,Time\n02-01-2025,10:00,02-01-2025,ACME,US1,Buy 10 @ 12.5 USD\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "Dutch"):
                DegiroReader().read([path])
