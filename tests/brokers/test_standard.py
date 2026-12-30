import tempfile
import unittest
from datetime import date
from pathlib import Path

from portfolio.accounting.trades import TradeBook
from portfolio.brokers.standard import StandardReader
from portfolio.market.fx import FxRates

EXAMPLE = Path(__file__).resolve().parents[2] / "docs" / "standard-format.csv"


class StandardTest(unittest.TestCase):
    def read(self, text, name="Bank.csv"):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / name
            path.write_text(text, encoding="utf-8")
            return StandardReader().read([path])

    def test_documented_example(self):
        example = StandardReader().read([EXAMPLE])
        book = TradeBook(example, FxRates({}))
        self.assertEqual([(t.kind, t.quantity, t.value_eur) for t in book.trades],
                         [("buy", 1, 600), ("buy", 0.25, 250), ("sell", -0.25, 270)])
        self.assertEqual([(d.gross_eur, d.tax_eur) for d in book.dividends], [(0.7, 0.11)])
        self.assertAlmostEqual(sum(m.amount for m in example.cash_movements()), 420.04)

    def test_file_saved_by_dutch_excel(self):
        account = self.read("date;type;isin;quantity;amount\n30-12-2026;buy;IE1;1,5;-30,25\n", "Trading 212.csv")
        (bought,) = account.mutations
        self.assertEqual((bought.date, bought.quantity, bought.amount), (date(2026, 12, 30), 1.5, -30.25))
        self.assertEqual(account.ends, {"Trading 212": date(2026, 12, 30)})

    def test_split_keeps_the_position(self):
        account = self.read("date,type,isin,quantity,amount\n2026-01-05,buy,US1,2,-100\n"
                            "2026-02-02,corporate_sell,US1,2,0\n2026-02-02,corporate_buy,US2,20,0\n")
        trades = TradeBook(account, FxRates({})).by_isin()
        self.assertEqual([(t.kind, t.quantity) for t in trades["US2"]], [("buy", 2), ("adjust", 18)])

    def test_mistakes_name_the_line(self):
        for line, reason in (("2026-01-05,buy,IE1,1,30", "wrong sign"), ("2026-01-05,bought,IE1,1,-30", "unknown type"),
                             ("2026-01-05,sell,,1,30", "isin"), ("2026-01-05,buy,IE1,,-30", "quantity")):
            with self.assertRaisesRegex(ValueError, f"Bank.csv, line 2: .*{reason}"):
                self.read(f"date,type,isin,quantity,amount\n{line}\n")
        with self.assertRaisesRegex(ValueError, "no column amount"):
            self.read("date,type\n")
