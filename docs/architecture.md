# Architecture

```mermaid
flowchart LR
    exports[Exports in data] --> brokers --> statement[Statement] --> accounting
    yahoo[Yahoo Finance] --> market --> accounting
    accounting --> dashboard --> page[dashboard.html]
```

| Package in `src/portfolio` | Responsibility |
| --- | --- |
| `app.py`, `server.py` | Command line, and the local server behind the Refresh button |
| `models.py` | The data objects that the packages exchange |
| `brokers/` | One reader per broker; each turns its export into a `Statement` |
| `accounting/` | Trades, splits, cost basis, daily value, costs and dividends |
| `market/` | Prices, exchange rates, classification, beta and volatility |
| `dashboard/` | The data sets, and the web page in `web/` with one JavaScript file per page |

## Principles

- **Only `brokers/` knows a broker's format.** Everything after it works with `Statement`, a list
  of `Mutation` objects with a `MutationType`.
- **Python prepares, the page aggregates.** Python writes daily series and dated events. The page
  calculates every figure for the period you choose, so changing the period needs no server.
- **Every combination of brokers is calculated from its statements.** That gives a security held
  at two brokers the right cost basis. It takes 2ⁿ − 1 data sets for n brokers, so the page grows
  quickly beyond four.
- **The server listens on this computer only** and refuses requests for other host names.

## The data folder

| Path | Content |
| --- | --- |
| `data/<broker>/` | Your exports, see [brokers.md](brokers.md) |
| `data/tickers.json` | Optional: your own ISIN to Yahoo ticker choices |
| `data/yahoo_cache.json` | Downloaded prices and company data; safe to delete |
| `data/dashboard.html` | The finished page, with your whole portfolio in it |

Git ignores all of it.
