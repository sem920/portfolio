import tempfile
import unittest
from pathlib import Path

from portfolio.app import DashboardApp
from portfolio.brokers import READERS


class ExportFolderTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data = Path(folder.name)
        self.app = DashboardApp(self.data, port=0, serve=False)

    def error(self):
        with self.assertRaises(FileNotFoundError) as caught:
            self.app.build()
        return str(caught.exception)

    def test_every_module_in_the_brokers_package_is_used(self):
        self.assertEqual({reader.broker for reader in READERS}, {"DEGIRO", "Saxo", "Other"})

    def test_first_run_creates_the_folders_and_asks_for_exports(self):
        self.assertIn("Rekeningoverzicht", self.error())
        self.assertEqual({path.name for path in self.data.iterdir()}, {"degiro", "saxo", "other"})

    def test_misplaced_and_wrong_exports_are_explained(self):
        (self.data / "degiro").mkdir()
        (self.data / "degiro" / "Transactions.csv").touch()
        (self.data / "Account.csv").touch()
        message = self.error()
        self.assertIn("DEGIRO is missing", message)
        self.assertIn("Not used: Account.csv", message)
