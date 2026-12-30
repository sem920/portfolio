"""The shared weekday axis every daily series in the dashboard uses."""

from __future__ import annotations

from bisect import bisect_left
from collections.abc import Iterable, Mapping
from datetime import date, timedelta


class Timeline:
    """Weekdays from just before the first event up to and including today."""

    def __init__(self, first_event: date, today: date) -> None:
        start = self._previous_weekday(first_event)
        span = (today - start).days
        days = [start + timedelta(days=n) for n in range(span + 1)]
        self.days = [day for day in days if day.weekday() < 5 or day == today]

    @staticmethod
    def _previous_weekday(day: date) -> date:
        day -= timedelta(days=1)
        while day.weekday() >= 5:
            day -= timedelta(days=1)
        return day

    def __len__(self) -> int:
        return len(self.days)

    def index(self, when: date) -> int:
        """Position of `when`; weekends count towards the next weekday."""
        return min(bisect_left(self.days, when), len(self.days) - 1)

    def cumulative(self, flows: Iterable[tuple[date, float]]) -> list[float]:
        """Running total of dated amounts, per day."""
        daily = [0.0] * len(self)
        for when, amount in flows:
            daily[self.index(when)] += amount
        total, result = 0.0, []
        for amount in daily:
            total += amount
            result.append(total)
        return result

    def carry_forward(self, points: Mapping[date, float]) -> list[float | None]:
        """Last known value on or before each day; None before the first one."""
        ordered = sorted(points.items())
        result: list[float | None] = []
        position, value = 0, None
        for day in self.days:
            while position < len(ordered) and ordered[position][0] <= day:
                value = ordered[position][1]
                position += 1
            result.append(value)
        return result
