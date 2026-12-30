"""Local web server behind the refresh button."""

from __future__ import annotations

from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from portfolio.app import DashboardApp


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
