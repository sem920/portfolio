"""Everything that talks to Yahoo Finance."""

from __future__ import annotations

import json
import logging
from collections.abc import Callable, Iterable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict
from datetime import date, timedelta
from pathlib import Path

import yfinance as yf

from portfolio.models import Quotes, SecurityProfile

_PENCE = {"GBp", "GBX"}
_WORKERS = 6
_SPIKE = 0.12


def without_spikes(closes: dict[date, float]) -> dict[date, float]:
    """Drop one-day errors: a jump that is completely undone the next day."""
    days = sorted(closes)
    spikes = {
        day for before, day, after in zip(days, days[1:], days[2:])
        if abs(closes[day] / closes[before] - 1) > _SPIKE
        and abs(closes[after] / closes[before] - 1) < _SPIKE / 4
    }
    return {day: closes[day] for day in days if day not in spikes}


class YahooCache:
    """Small JSON file holding ISIN -> ticker and company profiles."""

    _VERSION = 2  # raise when profiles gain information, so that all are fetched again

    def __init__(self, path: Path) -> None:
        self._path = path
        try:
            content = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            content = {}
        self.tickers: dict[str, str] = content.get("tickers", {})
        is_current = content.get("version") == self._VERSION
        self._profiles: dict[str, dict] = content.get("profiles", {}) if is_current else {}

    def profile(self, ticker: str, max_age: timedelta) -> SecurityProfile | None:
        entry = self._profiles.get(ticker)
        if entry and date.today() - date.fromisoformat(entry["fetched"]) <= max_age:
            return SecurityProfile(**entry["profile"])
        return None

    def store_profile(self, ticker: str, profile: SecurityProfile) -> None:
        self._profiles[ticker] = {
            "fetched": date.today().isoformat(),
            "profile": asdict(profile),
        }

    def save(self) -> None:
        content = {"version": self._VERSION, "tickers": self.tickers, "profiles": self._profiles}
        self._path.write_text(json.dumps(content, indent=1, sort_keys=True), encoding="utf-8")


class YahooMarket:
    """Quotes, tickers and company data, fetched once and kept in memory.

    `refresh` asks Yahoo only for the last month of series already loaded,
    which is what makes the dashboard's refresh button quick."""

    def __init__(self, cache_path: Path, own_tickers: dict[str, str] | None = None) -> None:
        """`own_tickers` go before what Yahoo finds for an ISIN."""
        logging.getLogger("yfinance").setLevel(logging.CRITICAL)
        self._cache = YahooCache(cache_path)
        self._own_tickers = own_tickers or {}
        self._quotes: dict[str, Quotes] = {}
        self._start: date | None = None
        self._unavailable: set[str] = set()  # not asked for again in this session
        self.problems: list[str] = []

    # -- lookups -----------------------------------------------------------

    def tickers(self, isins: Iterable[str]) -> dict[str, str]:
        """Yahoo ticker per ISIN; ISINs unknown to Yahoo are left out."""
        isins = set(isins)
        unknown = isins - self._own_tickers.keys() - self._cache.tickers.keys() - self._unavailable
        for isin, ticker in self._parallel(self._search_isin, unknown):
            if ticker:
                self._cache.tickers[isin] = ticker
            elif ticker is not None:
                self._unavailable.add(isin)
        self._cache.save()
        known = self._cache.tickers | self._own_tickers
        return {isin: known[isin] for isin in isins if isin in known}

    def quotes(self, tickers: Iterable[str], start: date) -> dict[str, Quotes]:
        """Daily history since `start`; tickers without any data are left out."""
        tickers = set(tickers)
        if self._start is None or start < self._start:
            self._quotes, self._start = {}, start
        missing = tickers - self._quotes.keys() - self._unavailable
        for ticker, quotes in self._parallel(self._download, missing):
            if quotes:
                self._quotes[ticker] = quotes
            else:
                self._unavailable.add(ticker)
        return {t: self._quotes[t] for t in tickers if t in self._quotes}

    def refresh(self, tickers: Iterable[str]) -> None:
        """Update already loaded series with the most recent prices."""
        loaded = set(tickers) & self._quotes.keys()
        for ticker, recent in self._parallel(self._download_recent, loaded):
            if not recent:
                continue
            quotes = self._quotes[ticker]
            if recent.splits.keys() - quotes.splits.keys():
                del self._quotes[ticker]  # all older closes changed: reload fully
                continue
            quotes.closes = without_spikes(quotes.closes | recent.closes)
            quotes.dividends |= recent.dividends

    def profiles(self, tickers: Iterable[str], max_age: timedelta) -> dict[str, SecurityProfile]:
        tickers = set(tickers)
        missing = [ticker for ticker in tickers if not self._cache.profile(ticker, max_age)]
        for ticker, profile in self._parallel(self._download_profile, missing):
            if profile:
                self._cache.store_profile(ticker, profile)
        self._cache.save()
        return {ticker: self._cache.profile(ticker, timedelta.max) or SecurityProfile() for ticker in tickers}

    # -- downloads ---------------------------------------------------------

    def _parallel[T](self, job: Callable[[str], T], keys: Iterable[str]) -> list[tuple[str, T | None]]:
        def attempt(key: str) -> tuple[str, T | None]:
            try:
                return key, job(key)
            except Exception as error:  # yfinance raises many unrelated types
                self.problems.append(f"Yahoo Finance: {key}: {error}")
                return key, None

        with ThreadPoolExecutor(_WORKERS) as pool:
            return list(pool.map(attempt, sorted(keys)))

    @staticmethod
    def _search_isin(isin: str) -> str:
        return yf.utils.get_ticker_by_isin(isin)

    def _download(self, ticker: str) -> Quotes | None:
        end = date.today() + timedelta(days=1)
        return self._fetch(ticker, start=self._start.isoformat(), end=end.isoformat())

    def _download_recent(self, ticker: str) -> Quotes | None:
        return self._fetch(ticker, period="1mo")

    @staticmethod
    def _fetch(ticker: str, **window: str) -> Quotes | None:
        security = yf.Ticker(ticker)
        frame = security.history(interval="1d", auto_adjust=False, **window)
        if frame is None or frame.empty:
            return None
        metadata = security.get_history_metadata() or {}
        currency = metadata.get("currency") or "EUR"
        scale = 0.01 if currency in _PENCE else 1.0

        def column(name: str, factor: float = 1.0) -> dict[date, float]:
            if name not in frame:
                return {}
            values = frame[name].dropna()
            return {day.date(): float(v) * factor for day, v in values.items() if v > 0}

        closes = column("Close", scale)
        if not closes:
            return None
        return Quotes(
            ticker=ticker,
            currency="GBP" if currency in _PENCE else currency.upper(),
            exchange=metadata.get("exchangeName") or "",
            closes=without_spikes(closes),
            dividends=column("Dividends", scale),
            splits=column("Stock Splits"),
        )

    @staticmethod
    def _size(security: yf.Ticker, info: dict) -> float | None:
        """Market value of the company; Yahoo fills different fields per listing."""
        if size := info.get("marketCap"):
            return float(size)
        scale = 0.01 if info.get("currency") in _PENCE else 1.0
        price = info.get("regularMarketPrice") or info.get("previousClose")
        shares = info.get("impliedSharesOutstanding") or info.get("sharesOutstanding")
        if price and shares:
            return price * shares * scale
        try:
            size = security.fast_info["marketCap"]
        except Exception:  # raised in many ways when the number of shares is unknown
            return None
        return float(size) * scale if size else None

    @staticmethod
    def _download_profile(ticker: str) -> SecurityProfile:
        security = yf.Ticker(ticker)
        info = security.info or {}
        profile = SecurityProfile(
            name=info.get("longName") or info.get("shortName") or "",
            quote_type=info.get("quoteType") or "",
            sector=info.get("sector") or "",
            industry=info.get("industry") or "",
            country=info.get("country") or "",
            market_cap=YahooMarket._size(security, info),
            currency=(info.get("currency") or "").upper(),
        )
        if profile.quote_type in ("ETF", "MUTUALFUND"):
            try:
                profile.sector_weights = dict(security.funds_data.sector_weightings or {})
            except Exception:  # not every fund publishes its holdings
                pass
            return profile
        try:
            events = security.calendar or {}
        except Exception:  # no calendar for this listing
            events = {}
        profile.ex_dividend_date = str(events.get("Ex-Dividend Date") or "")
        profile.dividend_date = str(events.get("Dividend Date") or "")
        profile.earnings_dates = [str(day) for day in events.get("Earnings Date") or []]
        return profile
