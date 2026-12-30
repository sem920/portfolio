# Portfolio dashboard for DEGIRO and Saxo

Turns your brokers' transaction exports into an interactive dashboard: worth, returns,
dividends, a dividend calendar, costs and risk. Prices, exchange rates and company data
come from Yahoo Finance. It runs on your own computer; there is no account or server.

## Start

You need Python 3.12 or newer and a recent browser.

1. Install: `pip install -r requirements.txt`
2. Save your exports in the `data` folder; one broker is enough:
   - **DEGIRO:** Inbox > Account statement (Rekeningoverzicht), full period, as `Account.csv`.
   - **Saxo:** the transactions overview, exported to Excel, keeping its name
     `Transactions_....xlsx`. Several exports may overlap; every booking counts once.
3. Run `python main.py`

The dashboard opens in your browser. **Refresh** rereads the exports and fetches the latest
prices while `main.py` is running. To use another folder: `python main.py path/to/folder`.
See `python main.py --help` for all options.

**Limits:** both exports must be in Dutch, and the account in euros.

**Wrong prices?** If Yahoo picks the wrong listing for an ISIN, name the right one in
`data/tickers.json`, for example `{"IE00B5BMR087": "CSPX.AS"}`.

## Privacy

- Your exports, the price cache and the finished `dashboard.html` stay in `data`. Git ignores
  everything in there, so none of it ends up in a commit.
- `data/dashboard.html` contains your whole portfolio. Share the code, not that file.
- Yahoo Finance receives the ISINs and tickers you look up. Elbstream, which provides the
  logos, receives the ISINs. Neither gets amounts or names.

## Code

| File | Responsibility |
| --- | --- |
| `degiro/degiro_reader.py`, `saxo_reader.py` | Read each broker's export |
| `degiro/statement.py` | The common form both are turned into |
| `degiro/trades.py` | Trades, splits, ISIN changes, costs, received dividends |
| `degiro/market.py`, `fx.py` | Yahoo Finance and currency conversion |
| `degiro/portfolio.py` | Cost basis and daily valuation per position |
| `degiro/dividends.py` | Announced and estimated dividends, dividend growth |
| `degiro/security.py`, `risk.py`, `reference.py` | Classification, beta and volatility, lookup tables |
| `degiro/dashboard.py`, `app.py` | Build the page and serve it |
| `degiro/web/` | HTML, CSS and one JavaScript file per page |

To add a broker, write a `StatementReader` and list it in `READERS` in `degiro/app.py`.
Tests: `python -m unittest discover tests`.

`math.woff2` is a subset of Latin Modern Math (GUST Font License).
