"""What every broker module has to provide."""

from __future__ import annotations

from abc import ABC, abstractmethod
from pathlib import Path

from portfolio.accounting.statement import Statement


class StatementReader(ABC):
    """Reads the exports of one broker, kept in its own folder inside `data`."""

    broker: str  # name in the dashboard; in lower case also the folder's name
    pattern: str  # which files in that folder are exports, in any case
    instructions: str  # how to get the right export

    def folder(self, data: Path) -> Path:
        return data / self.broker.lower()

    def find(self, data: Path) -> list[Path]:
        # "~$..." are the lock files Excel creates while a workbook is open.
        files = self.folder(data).glob(self.pattern, case_sensitive=False)
        return sorted(path for path in files if not path.name.startswith("~$"))

    def statements(self, data: Path) -> dict[str, Statement]:
        """One statement per broker name; empty without exports."""
        paths = self.find(data)
        return {self.broker: self.read(paths)} if paths else {}

    def warning(self, data: Path) -> str:
        """Explains why files in the folder are not used."""
        if self.find(data) or not any(self.folder(data).glob("*")):
            return ""
        return f"{self.broker} is missing: no file in {self.folder(data)} is the right export. {self.instructions}"

    @abstractmethod
    def read(self, paths: list[Path]) -> Statement: ...
