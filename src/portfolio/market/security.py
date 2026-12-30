"""How a security is described and grouped in the allocation charts."""

from __future__ import annotations

import re

from portfolio.market.reference import CONTINENT_BY_COUNTRY, EXCHANGES, FUND_SECTORS, MARKET_CAP_BUCKETS
from portfolio.models import Quotes, SecurityProfile

_OPTION = re.compile(r"\s[CP]\d+(\.\d+)?\s\d{2}[A-Z]{3}\d{2}$")
_COMMODITY = re.compile(r"\bETC\b|PHYSICAL|GOLD BULLION", re.IGNORECASE)
_LEVERAGED = re.compile(r"WARRANT|TURBO|SPRINTER", re.IGNORECASE)


class Security:
    """Classification of one security from its Yahoo profile and its name."""

    def __init__(
        self, name: str, isin: str, quotes: Quotes | None, profile: SecurityProfile,
        size_eur: float | None,
    ) -> None:
        self._statement_name = name
        self._profile = profile
        self._size_eur = size_eur
        self.isin = isin
        self.ticker = quotes.ticker if quotes else ""
        self._exchange = EXCHANGES.get(quotes.exchange) if quotes else None
        self._exchange_code = quotes.exchange if quotes else ""

    @property
    def name(self) -> str:
        if self.type == "Option" or not self._profile.name:
            return self._statement_name
        return self._profile.name

    @property
    def type(self) -> str:
        if _OPTION.search(self._statement_name):
            return "Option"
        if _LEVERAGED.search(self._statement_name):
            return "Warrant"
        if _COMMODITY.search(self._statement_name):
            return "Commodity (ETC)"
        return {"ETF": "ETF", "MUTUALFUND": "Fund"}.get(self._profile.quote_type, "Stock")

    @property
    def _is_company(self) -> bool:
        return self.type == "Stock"

    def groups(self) -> dict[str, dict[str, float]]:
        """Per allocation tab, the share of this security in each group."""
        other = f"{self.type}s" if self.type in ("ETF", "Fund", "Option", "Warrant") else self.type
        fallback = "Unknown" if self._is_company else other
        country = self._profile.country or fallback
        return {
            "Sector": self._sectors(fallback),
            "Industry": {self._profile.industry or fallback: 1.0},
            "Market cap": {self._cap_bucket(fallback): 1.0},
            "Continent": {CONTINENT_BY_COUNTRY.get(country, fallback): 1.0},
            "Country": {country: 1.0},
            "Exchange": {self.exchange: 1.0},
            "Security type": {self.type: 1.0},
        }

    @property
    def exchange(self) -> str:
        return self._exchange[0] if self._exchange else self._exchange_code or "Not listed on Yahoo"

    @property
    def location(self) -> list | None:
        """[city, latitude, longitude] of the exchange."""
        return list(self._exchange[1:]) if self._exchange else None

    def _sectors(self, fallback: str) -> dict[str, float]:
        """Funds are looked through to the sectors they invest in."""
        weights = {
            FUND_SECTORS.get(key, key): weight
            for key, weight in self._profile.sector_weights.items()
            if weight > 0
        }
        total = sum(weights.values())
        if total:
            return {sector: weight / total for sector, weight in weights.items()}
        return {self._profile.sector or fallback: 1.0}

    def _cap_bucket(self, fallback: str) -> str:
        if not self._is_company or not self._size_eur:
            return fallback
        return next(label for floor, label in MARKET_CAP_BUCKETS if self._size_eur >= floor)
