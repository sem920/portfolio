"""Fills the web page with the data sets."""

from __future__ import annotations

import json
from base64 import b64encode
from pathlib import Path

from portfolio.dashboard.data import Payload


class DashboardPage:
    """Renders the data sets into one self-contained HTML file."""

    _WEB = Path(__file__).resolve().parent / "web"
    # Order matters: later scripts use the classes of earlier ones.
    _SCRIPTS = (
        "core", "math", "explain", "page", "model", "charts", "table", "portfolio", "performance",
        "dividend", "calendar", "actions", "risk", "analysis", "app",
    )

    def render(self, payload: Payload) -> str:
        data = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
        script = "\n".join(self._read(f"js/{name}.js") for name in self._SCRIPTS)
        parts = {
            "/*STYLES*/": self._read("styles.css"),
            "/*MATHFONT*/": b64encode((self._WEB / "math.woff2").read_bytes()).decode(),
            "/*WORLD*/": self._read("world_map.json"),
            "/*SCRIPT*/": script,
            "/*DATA*/": data.replace("</", "<\\/"),
        }
        html = self._read("index.html")
        for placeholder, content in parts.items():
            html = html.replace(placeholder, content)
        return html

    def _read(self, name: str) -> str:
        return (self._WEB / name).read_text(encoding="utf-8")
