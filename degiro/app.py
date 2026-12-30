"""Command line entry point and the local web server behind the refresh button."""

from __future__ import annotations

import argparse
import json
import sys
import threading
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from degiro.dashboard import BrokerSelections, DashboardPage
from degiro.degiro_reader import DegiroReader
from degiro.market import YahooMarket
from degiro.saxo_reader import SaxoReader
from degiro.statement import Statement

DATA_FOLDER = Path(__file__).resolve().parent.parent / "data"
READERS = (DegiroReader(), SaxoReader())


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
        parser = argparse.ArgumentParser(description="Portfolio dashboard for DEGIRO and Saxo")
        parser.add_argument("folder", nargs="?", type=Path, default=DATA_FOLDER,
                            help="folder with the broker exports (default: data)")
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

    def _warnings(self) -> list[str]:
        missing = [reader for reader in READERS if not reader.find(self._folder)]
        return [warning for reader in missing if (warning := reader.warning(self._folder))]

    def _read_statements(self) -> dict[str, Statement]:
        statements = {}
        for reader in READERS:
            if paths := reader.find(self._folder):
                try:
                    statements[reader.broker] = reader.read(paths)
                except PermissionError as error:
                    raise PermissionError(
                        f"{Path(error.filename).name} is in use. Close it in Excel and try again."
                    ) from error
        if not statements:
            options = "\n".join(f"  - {reader.instructions}" for reader in READERS)
            raise FileNotFoundError(
                "\n".join([f"no broker export in {self._folder}. Add at least one:", options, *self._warnings()])
            )
        return statements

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


class DashboardServer(ThreadingHTTPServer):
    """Serves the page on this computer only."""

    daemon_threads = True

    def __init__(self, app: DashboardApp, port: int) -> None:
        super().__init__(("127.0.0.1", port), _RequestHandler)
        self.app = app
        self.url = f"http://localhost:{port}/"
        self.allowed_hosts = {f"localhost:{port}", f"127.0.0.1:{port}"}


class _RequestHandler(BaseHTTPRequestHandler):
    server: DashboardServer

    def do_GET(self) -> None:
        if not self._is_local() or self.path.split("?")[0] != "/":
            self._reply(HTTPStatus.NOT_FOUND)
        else:
            self._reply(HTTPStatus.OK, self.server.app.page(), "text/html; charset=utf-8")

    def do_POST(self) -> None:
        # Browsers do not let other websites send this header, so only the
        # dashboard itself can trigger a refresh.
        if not self._is_local() or self.path != "/refresh" or "X-Dashboard" not in self.headers:
            self._reply(HTTPStatus.NOT_FOUND)
            return
        try:
            self.server.app.build()
        except Exception as error:  # report it in the page instead of dying
            self._reply(HTTPStatus.INTERNAL_SERVER_ERROR, str(error).encode())
        else:
            self._reply(HTTPStatus.NO_CONTENT)

    def _is_local(self) -> bool:
        """Reject requests for other host names (DNS rebinding)."""
        return self.headers.get("Host") in self.server.allowed_hosts

    def _reply(self, status: HTTPStatus, body: bytes = b"", content_type: str = "text/plain") -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:
        """Keep the terminal quiet."""
