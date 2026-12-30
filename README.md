# Portfolio dashboard

Turns your brokers' transaction exports into one interactive dashboard: worth, returns,
dividends, a dividend calendar, costs and risk. Prices, exchange rates and company data come from
Yahoo Finance. It runs on your own computer; there is no account or online server.

DEGIRO and Saxo are supported. Any other broker can be added, [with or without code](docs/brokers.md).

## Start

You need Python 3.12 or newer and a recent browser.

1. Download: `git clone https://github.com/sem920/portfolio.git` and `cd portfolio`
2. Install: `pip install -e .`
3. Run `python main.py` once. It creates a folder per broker and says which export it needs.
4. Save your exports and run it again:

   | Folder | Export |
   | --- | --- |
   | `data/degiro` | Account statement (Rekeningoverzicht), full period, as `Account.csv` |
   | `data/saxo` | Transactions overview, exported to Excel, keeping its name |
   | `data/other` | Any other broker, in the [standard layout](docs/brokers.md#without-code-the-standard-layout) |

The dashboard opens in your browser. **Refresh** rereads the exports and fetches the latest prices
while `main.py` is running. See `python main.py --help` for all options.

**Limits:** the DEGIRO and Saxo exports must be in Dutch, and results are in euros.

**Wrong prices?** If Yahoo picks the wrong listing for an ISIN, name the right one in
`data/tickers.json`, for example `{"IE00B5BMR087": "CSPX.AS"}`.

## Privacy

- Your exports, the price cache and the finished `dashboard.html` stay in `data`. Git ignores
  everything in there, so none of it ends up in a commit.
- `data/dashboard.html` contains your whole portfolio. Share the code, not that file.
- Yahoo Finance receives the ISINs and tickers you look up. Elbstream, which provides the logos,
  receives the ISINs. Neither gets amounts or names.

## Development

```
├── data/            your exports and the finished page, ignored by Git
├── docs/            architecture, and how to add a broker
├── src/portfolio/   the package
├── tests/           tests with invented transactions
└── main.py          starts the dashboard
```

`pip install -e .[dev]`, then `pytest` and `ruff check .`. GitHub runs both on every push. The code
is explained in [docs/architecture.md](docs/architecture.md).

## Licence

[MIT](LICENSE). The font `math.woff2` is a subset of Latin Modern Math and keeps its own licence, the
GUST Font License.
