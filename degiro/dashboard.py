"""Combines broker statements and Yahoo data into the dashboard's data sets."""

from __future__ import annotations

import json
from base64 import b64encode
from collections import defaultdict
from collections.abc import Iterable
from datetime import date, datetime, timedelta
from itertools import combinations
from pathlib import Path
from typing import Any

from degiro.dividends import DividendOutlook
from degiro.fx import FxRates
from degiro.market import YahooMarket
from degiro.models import Dividend, MutationType as T, Quotes, SecurityProfile
from degiro.portfolio import Position
from degiro.reference import BENCHMARKS, MARKET_BENCHMARK, RISK_FREE_RATE, TOTAL_RETURN_INDICES
from degiro.risk import PriceStatistics, weekly_returns
from degiro.security import Security
from degiro.statement import Statement
from degiro.timeline import Timeline
from degiro.trades import TradeBook

_DIVIDEND_GROWTH_YEARS = (0, 1, 2, 3, 5)
_HISTORY = timedelta(days=6 * 365 + 60)  # enough for five years of dividend growth
_RISK_WEEKS = 52  # weekly returns per holding, for its share in the risk
_MARGIN = timedelta(days=10)  # so that a price is known when the account starts

Payload = dict[str, Any]


def _rounded(values: list[float | None], digits: int = 2) -> list[float | None]:
    return [None if value is None else round(value, digits) for value in values]


class DashboardData:
    """Builds the JSON document the web page draws one broker selection from.

    Python prepares daily series and dated events; the page aggregates them
    for whichever period or date the viewer selects."""

    def __init__(self, statement: Statement, market: YahooMarket) -> None:
        self._statement = statement
        self._market = market
        self._today = date.today()
        self._timeline = Timeline(statement.first_date, self._today)
        self._past_year = Timeline(self._today - timedelta(weeks=_RISK_WEEKS + 1), self._today)
        self._history_start = min(statement.first_date - _MARGIN, self._today - _HISTORY)
        self._indices = self._load_indices()
        self._fx = self._load_fx()
        self._book = TradeBook(statement, self._fx)
        self._positions = self._load_positions()
        self._profiles = self._load_profiles()
        self._receipts: dict[str, list[Dividend]] = defaultdict(list)
        for receipt in self._book.dividends:
            self._receipts[receipt.isin].append(receipt)
        self._outlooks = [self._outlook(position) for position in self._positions]
        self._index = {position.isin: n for n, position in enumerate(self._positions)}

    @property
    def live_tickers(self) -> set[str]:
        """Everything a price refresh has to update."""
        securities = {
            p.quotes.ticker for p in self._positions if p.is_open and p.prices.is_live
        }
        currencies = {FxRates.ticker(currency) for currency in self._fx.currencies}
        return securities | currencies | set(BENCHMARKS.values())

    def to_payload(self) -> Payload:
        benchmarks = self._benchmarks()
        return {
            "asOf": datetime.now().isoformat(timespec="seconds"),
            "statements": {broker: end.isoformat() for broker, end in self._statement.ends.items()},
            "riskFree": RISK_FREE_RATE,
            "marketBenchmark": MARKET_BENCHMARK,
            "days": [day.isoformat() for day in self._timeline.days],
            "months": [day.isoformat() for day in self._month_ends()],
            "cash": self._cash(),
            "deposits": self._deposits(),
            "benchmarks": {name: _rounded(series, 3) for name, series in benchmarks.items()},
            "withDividends": [
                name for name, quotes in self._indices.items()
                if name in TOTAL_RETURN_INDICES or quotes.dividends
            ],
            "positions": [
                self._position(position, outlook, benchmarks.get(MARKET_BENCHMARK))
                for position, outlook in zip(self._positions, self._outlooks)
            ],
            "costs": self._costs(),
            "dividends": self._dividends(),
            "events": self._events(),
            "actions": self._actions(),
            "notes": self._notes(),
        }

    # -- loading -----------------------------------------------------------

    def _load_indices(self) -> dict[str, Quotes]:
        quotes = self._market.quotes(BENCHMARKS.values(), self._history_start)
        return {name: quotes[ticker] for name, ticker in BENCHMARKS.items() if ticker in quotes}

    def _load_fx(self, listings: Iterable[Quotes] = ()) -> FxRates:
        """Rates for all currencies in the statement, the indices and `listings`."""
        quoted = {q.currency for q in (*self._indices.values(), *listings)}
        tickers = {c: FxRates.ticker(c) for c in self._statement.currencies | quoted if c != "EUR"}
        quotes = self._market.quotes(tickers.values(), self._history_start)
        return FxRates({c: quotes[t] for c, t in tickers.items() if t in quotes})

    def _load_positions(self) -> list[Position]:
        trades = self._book.by_isin()
        tickers = self._market.tickers(trades)
        quotes = self._market.quotes(tickers.values(), self._history_start)
        self._fx = self._load_fx(quotes.values())
        return [
            Position(group, quotes.get(tickers.get(isin, "")), self._fx, self._timeline)
            for isin, group in trades.items()
        ]

    def _load_profiles(self) -> dict[str, SecurityProfile]:
        """Sold securities only matter for time travel, so theirs may be older."""
        live = [p for p in self._positions if p.prices.is_live]
        held = {p.quotes.ticker for p in live if p.is_open}
        sold = {p.quotes.ticker for p in live} - held
        return (
            self._market.profiles(sold, max_age=timedelta(days=60))
            | self._market.profiles(held, max_age=timedelta(days=0))
        )

    def _profile(self, position: Position) -> SecurityProfile:
        return self._profiles.get(position.quotes.ticker if position.quotes else "", SecurityProfile())

    def _size_eur(self, position: Position) -> float | None:
        """Market value of the company."""
        profile = self._profile(position)
        if not profile.market_cap or not self._fx.supports(profile.currency):
            return None
        return self._fx.to_eur(profile.market_cap, profile.currency, self._today)

    def _outlook(self, position: Position) -> DividendOutlook:
        statement_end = min(self._statement.ends[trade.broker] for trade in position.trades)
        return DividendOutlook(
            position, self._receipts[position.isin], self._profile(position), self._fx,
            statement_end, self._today,
        )

    @staticmethod
    def _broker_shares(position: Position) -> dict[str, float]:
        """How the units are spread over brokers (units bought, once sold)."""
        units: dict[str, float] = defaultdict(float)
        for trade in position.trades:
            if position.is_open or trade.quantity > 0:
                units[trade.broker] += trade.quantity
        total = sum(units.values())
        return {broker: held / total for broker, held in units.items() if abs(held) > 1e-9}

    # -- account series ----------------------------------------------------

    def _cash(self) -> list[float]:
        by_currency: dict[str, list] = defaultdict(list)
        for m in self._statement.cash_movements():
            by_currency[m.currency].append((m.date, m.amount))
        total = [0.0] * len(self._timeline)
        for currency, flows in by_currency.items():
            for n, balance in enumerate(self._timeline.cumulative(flows)):
                if abs(balance) > 0.004:
                    total[n] += self._fx.to_eur(balance, currency, self._timeline.days[n])
        return _rounded(total)

    def _deposits(self) -> list[float]:
        flows = [
            (m.date, self._fx.to_eur(m.amount, m.currency, m.date))
            for m in self._statement.of_type(T.DEPOSIT) if m.amount
        ]
        return _rounded(self._timeline.cumulative(flows))

    def _benchmarks(self) -> dict[str, list[float | None]]:
        """Index levels in EUR, so they compare fairly with a EUR account."""
        return {
            name: self._timeline.carry_forward(self._in_eur(quotes))
            for name, quotes in self._indices.items()
            if self._fx.supports(quotes.currency)
        }

    def _month_ends(self) -> list[date]:
        days = self._timeline.days
        return [
            day for day, following in zip(days, days[1:]) if day.month != following.month
        ] + [days[-1]]

    def _in_eur(self, quotes: Quotes) -> dict[date, float]:
        """Levels in EUR, with dividends reinvested where Yahoo reports them."""
        return {
            day: level * self._fx.rate(quotes.currency, day)
            for day, level in quotes.total_return().items()
        }

    # -- positions ---------------------------------------------------------

    def _position(
        self, position: Position, outlook: DividendOutlook, market: list | None
    ) -> Payload:
        security = Security(
            position.name, position.isin, position.quotes if position.prices.is_live else None,
            self._profile(position), self._size_eur(position),
        )
        span = slice(position.start, position.end + 1)
        baseline = position.fx_gain[max(position.start - 1, 0)]
        return {
            "name": security.name,
            "isin": position.isin,
            "ticker": security.ticker,
            "type": security.type,
            "currency": position.prices.currency,
            "exchange": security.exchange,
            "location": security.location,
            "groups": security.groups() | {
                "Currency": {position.prices.currency: 1.0},
                "Broker": self._broker_shares(position),
            },
            "open": position.is_open,
            "note": position.prices.note,
            "start": position.start,
            "worth": _rounded(position.worth[span]),
            "price": _rounded(position.prices.local[span], 4),
            "splits": [
                [self._timeline.index(day), ratio] for day, ratio in position.prices.splits.items()
                if day >= position.trades[0].date
            ],
            "fxGain": _rounded([gain - baseline for gain in position.fx_gain[span]]),
            "trades": [
                {
                    "day": self._timeline.index(result.trade.date),
                    "date": result.trade.date.isoformat(),
                    "kind": result.trade.kind,
                    "units": round(result.trade.quantity, 6),
                    "eur": round(result.trade.value_eur, 2),
                    "price": round(result.trade.price, 6),
                    "currency": result.trade.currency,
                    "held": round(result.quantity, 6),
                    "basis": round(result.cost_basis, 2),
                    "realized": round(result.realized, 2),
                }
                for result in position.results
            ],
            "taxRate": round(outlook.tax_rate, 4),
            "padi": _rounded([outlook.yearly_income(day) for day in self._month_ends()]),
            "perShare": [
                round(outlook.yearly_per_share(self._today - timedelta(days=365 * years)), 6)
                for years in _DIVIDEND_GROWTH_YEARS
            ],
            **self._risk(position, market),
        }

    def _risk(self, position: Position, market: list | None) -> Payload:
        if not (position.is_open and position.prices.is_live and market):
            return {"beta": None, "volatility": None, "weekly": None}
        adjusted = self._timeline.carry_forward(position.quotes.closes)
        statistics = PriceStatistics(adjusted, market)
        beta, volatility = _rounded([statistics.beta(), statistics.volatility()], 4)
        levels = self._past_year.carry_forward(self._in_eur(position.quotes))
        weekly = weekly_returns(levels)[-_RISK_WEEKS:]
        is_complete = len(weekly) == _RISK_WEEKS and None not in weekly
        return {
            "beta": beta, "volatility": volatility, "weekly": _rounded(weekly, 5) if is_complete else None,
        }

    # -- dated events ------------------------------------------------------

    def _costs(self) -> list[list]:
        return [
            [self._timeline.index(c.date), self._index.get(c.isin), c.category, round(c.amount_eur, 2)]
            for c in self._book.costs
        ]

    def _dividends(self) -> list[Payload]:
        upcoming = [
            dividend
            for position, outlook in zip(self._positions, self._outlooks)
            for dividend in outlook.upcoming()
        ]
        return [
            {
                "date": d.date.isoformat(),
                "position": self._index.get(d.isin),
                "gross": round(d.gross_eur, 2),
                "tax": round(d.tax_eur, 2),
                "status": d.status,
                "exDate": d.ex_date.isoformat() if d.ex_date else None,
            }
            for d in sorted(self._book.dividends + upcoming, key=lambda d: d.date)
        ]

    def _events(self) -> list[Payload]:
        """Ex-dividend dates and earnings; payments come from `dividends`."""
        events = []
        for n, (position, outlook) in enumerate(zip(self._positions, self._outlooks)):
            ex_dates = {
                ex for ex in outlook.ex_dates if position.quantity_on(ex - timedelta(days=1)) > 0
            }
            ex_dates |= {d.ex_date for d in outlook.upcoming()}
            events += [(ex.isoformat(), n, "Ex-dividend") for ex in ex_dates]
            if position.is_open:
                events += [(day, n, "Earnings") for day in self._profile(position).earnings_dates[:1]]
        return [{"date": day, "position": n, "kind": kind} for day, n, kind in sorted(events)]

    def _actions(self) -> list[Payload]:
        """The searchable log, newest first."""
        actions = [
            {
                "broker": t.broker, "date": t.date.isoformat(), "position": self._index[t.isin],
                "kind": {"buy": "Buy", "sell": "Sell", "adjust": "Corporate action"}[t.kind],
                "label": t.label, "units": abs(t.quantity), "price": round(t.price, 4),
                "currency": t.currency,
                "cash": round(-t.value_eur if t.kind == "buy" else t.value_eur, 2),
            }
            for t in self._book.trades
        ]
        actions += [
            {
                "broker": d.broker, "date": d.date.isoformat(),
                "position": self._index.get(d.isin), "kind": "Dividend",
                "label": "Dividend received", "cash": round(d.gross_eur - d.tax_eur, 2),
            }
            for d in self._book.dividends
        ]
        actions += [
            {
                "broker": c.broker, "date": c.date.isoformat(), "position": self._index.get(c.isin),
                "kind": "Costs" if c.amount_eur > 0 else "Income",
                "label": c.label, "cash": round(-c.amount_eur, 2),
            }
            for c in self._book.costs
        ]
        actions += [
            {
                "broker": m.broker, "date": m.date.isoformat(), "position": None,
                "kind": "Deposit" if m.amount > 0 else "Withdrawal", "label": m.description,
                "cash": round(self._fx.to_eur(m.amount, m.currency, m.date), 2),
            }
            for m in self._statement.of_type(T.DEPOSIT) if m.amount
        ]
        return sorted(actions, key=lambda action: action["date"], reverse=True)

    def _notes(self) -> list[str]:
        """Caveats about the data, shown on the Analysis page."""
        notes = [
            f"{position.name}: {position.prices.note}. Valued at your own trade prices."
            for position in self._positions if position.is_open and position.prices.note
        ]
        notes += [
            f"{broker}: cash in {currency} is off by {difference:+.2f} from the reported balance."
            for (broker, currency), difference in self._statement.balance_differences().items()
        ]
        return notes + self._statement.notes + self._market.problems


class BrokerSelections:
    """One data set for every combination of brokers the viewer can tick.

    Each is calculated from the statements themselves, so a security held at
    two brokers has the right cost basis in every combination."""

    def __init__(self, statements: dict[str, Statement], market: YahooMarket) -> None:
        self._brokers = list(statements)
        # All brokers together come first: that loads every quote in one go.
        self._data = {
            "+".join(chosen): DashboardData(
                Statement.combine(statements[broker] for broker in chosen), market
            )
            for size in range(len(self._brokers), 0, -1)
            for chosen in combinations(self._brokers, size)
        }

    @property
    def live_tickers(self) -> set[str]:
        return next(iter(self._data.values())).live_tickers

    def to_payload(self) -> Payload:
        return {
            "brokers": self._brokers,
            "selections": {key: data.to_payload() for key, data in self._data.items()},
        }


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
