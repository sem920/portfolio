"""Command line entry point: reads the exports, writes the page and serves it."""

from __future__ import annotations

import argparse
import json
import sys
import threading
import webbrowser
from pathlib import Path

from portfolio.accounting.statement import Statement
from portfolio.brokers import READERS
from portfolio.dashboard.data import BrokerSelections
from portfolio.dashboard.page import DashboardPage
from portfolio.market.yahoo import YahooMarket
from portfolio.server import DashboardServer

DATA_FOLDER = Path(__file__).resolve().parents[2] / "data"
_EXPORT_SUFFIXES = {".csv", ".xls", ".xlsx"}


class DashboardApp:
    """Builds dashboard.html and serves it with a working refresh button.

    Everything personal is read from and written to `folder`."""

    def __init__(self, folder: Path, port: int, serve: bool = True) -> None:
        self._folder = folder
        self._output = folder / "dashboard.html"
        self._port = port
        self._serve = serve
        self._market = YahooMarket(folder / "yahoo_cache.json", self._own_tickers())
        self._live_tickers: set[str] = set()
        self._lock = threading.Lock()

    @classmethod
    def from_command_line(cls) -> DashboardApp:
        parser = argparse.ArgumentParser(description="Portfolio dashboard from your brokers' exports")
        parser.add_argument("folder", nargs="?", type=Path, default=DATA_FOLDER,
                            help="folder with a subfolder of exports per broker (default: data)")
        parser.add_argument("--port", type=int, default=8765)
        parser.add_argument("--no-serve", action="store_true",
                            help="only write the HTML file, without the refresh button")
        options = parser.parse_args()
        if not options.folder.is_dir():
            parser.error(f"there is no folder {options.folder}")
        return cls(options.folder, options.port, serve=not options.no_serve)

    def _own_tickers(self) -> dict[str, str]:
        """Optional tickers.json with ISIN -> Yahoo ticker, for wrong matches."""
        path = self._folder / "tickers.json"
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}

    def run(self) -> None:
        print("Reading the statements and loading Yahoo Finance data...")
        try:
            self.build()
        except (OSError, LookupError, ValueError) as error:
            sys.exit(f"Could not build the dashboard: {error}")
        print(f"Wrote {self._output}")
        if self._serve:
            self._serve_forever()

    def build(self) -> None:
        """Read the statements again, update prices and rewrite the page."""
        with self._lock:
            self._market.problems.clear()
            self._market.refresh(self._live_tickers)
            data = BrokerSelections(self._read_statements(), self._market)
            html = DashboardPage().render(data.to_payload() | {"warnings": self._warnings()})
            self._output.write_text(html, encoding="utf-8")
            self._live_tickers = data.live_tickers

    def _read_statements(self) -> dict[str, Statement]:
        statements: dict[str, Statement] = {}
        for reader in READERS:
            reader.folder(self._folder).mkdir(exist_ok=True)
            try:
                found = reader.statements(self._folder)
            except PermissionError as error:
                raise PermissionError(
                    f"{Path(error.filename).name} is in use. Close it in Excel and try again."
                ) from error
            if twice := statements.keys() & found.keys():
                raise ValueError(f"there are two sets of exports for {', '.join(twice)}.")
            statements |= found
        if not statements:
            options = [f"  - {reader.folder(self._folder)}\n    {reader.instructions}" for reader in READERS]
            raise FileNotFoundError(
                "\n".join(["no broker export found. Add at least one:", *options, *self._warnings()])
            )
        return statements

    def _warnings(self) -> list[str]:
        warnings = [warning for reader in READERS if (warning := reader.warning(self._folder))]
        loose = [path.name for path in self._folder.iterdir() if path.suffix.lower() in _EXPORT_SUFFIXES]
        if loose:
            warnings.append(f"Not used: {', '.join(loose)}. Move exports to the folder of their broker.")
        return warnings

    def page(self) -> bytes:
        return self._output.read_bytes()

    def _serve_forever(self) -> None:
        server = DashboardServer(self, self._port)
        print(f"Dashboard: {server.url}  (press Ctrl+C to stop)")
        webbrowser.open(server.url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("Stopped.")
        finally:
            server.server_close()


def main() -> None:
    DashboardApp.from_command_line().run()
