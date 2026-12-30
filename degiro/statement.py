"""A broker statement in one common form, whichever broker it came from."""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections import defaultdict
from collections.abc import Iterable
from datetime import date
from pathlib import Path

from degiro.models import Mutation, MutationType as T

# Moves within the broker's own systems; they never change the balance.
_INTERNAL = {T.CASH_SWEEP, T.TRANSFER, T.RESERVATION}


class Statement:
    """Chronological mutations of one or more brokers."""

    def __init__(
        self, mutations: list[Mutation], ends: dict[str, date], notes: Iterable[str] = ()
    ) -> None:
        """`ends` gives the last day each broker's export covers."""
        self.mutations = sorted(mutations, key=lambda m: m.date)  # stable: keeps file order
        self.ends = ends
        self.notes = list(notes)

    @classmethod
    def combine(cls, statements: Iterable[Statement]) -> Statement:
        mutations: list[Mutation] = []
        ends: dict[str, date] = {}
        notes: list[str] = []
        for statement in statements:
            mutations += statement.mutations
            ends |= statement.ends
            notes += statement.notes
        return cls(mutations, ends, notes)

    @property
    def first_date(self) -> date:
        return self.mutations[0].date

    @property
    def currencies(self) -> set[str]:
        return {m.currency for m in self.mutations if m.currency}

    def of_type(self, *types: T) -> list[Mutation]:
        return [m for m in self.mutations if m.type in types]

    def cash_movements(self) -> list[Mutation]:
        """Every line that really changes the cash balance."""
        return [m for m in self.mutations if m.amount and m.type not in _INTERNAL]

    def balance_differences(self) -> dict[tuple[str, str], float]:
        """Computed minus reported cash per (broker, currency), where they
        disagree. Brokers that do not report balances are skipped."""
        computed: dict[tuple[str, str], float] = defaultdict(float)
        for mutation in self.cash_movements():
            computed[mutation.broker, mutation.currency] += mutation.amount or 0.0
        reported = {
            (m.broker, m.balance_currency): m.balance
            for m in self.mutations
            if m.balance_currency and m.balance is not None
        }
        return {
            key: round(computed[key] - balance, 2)
            for key, balance in reported.items()
            if abs(computed[key] - balance) > 0.05
        }


class StatementReader(ABC):
    """Finds and reads the export files of one broker."""

    broker: str
    pattern: str
    instructions: str

    def find(self, folder: Path) -> list[Path]:
        # "~$..." are the lock files Excel creates while a workbook is open.
        return [path for path in folder.glob(self.pattern) if not path.name.startswith("~$")]

    def warning(self, folder: Path) -> str:
        """Explains why nothing was found, if the folder suggests a mistake."""
        return ""

    @abstractmethod
    def read(self, paths: list[Path]) -> Statement: ...
