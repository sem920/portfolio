# Brokers

Each broker has its own folder inside `data`. The dashboard creates these folders the first
time it runs, reads whatever it finds and shows a checkbox per broker.

| Broker | Folder | File | Where to export it |
| --- | --- | --- | --- |
| DEGIRO | `data/degiro` | `Account.csv` | Inbox > Account statement (Rekeningoverzicht), full period, as CSV |
| Saxo | `data/saxo` | `Transactions_....xlsx` | Transactions overview, full period, to Excel; keep the file's name |
| Any other | `data/other` | `<Broker name>.csv` | Fill in the standard layout below |

DEGIRO: only the newest `Account*.csv` counts, because each export covers the full period.
Saxo: exports may overlap; every booking counts once. Both must be in Dutch.

There are two ways to add a broker. The standard layout needs no code and suits an account with
few transactions. A reader of its own is less work if you export regularly.

## Without code: the standard layout

Save a CSV file named after the broker, such as `data/other/Trading 212.csv`. Start from
[standard-format.csv](standard-format.csv).

| Column | Needed | Content |
| --- | --- | --- |
| `date` | always | `2026-12-30` or `30-12-2026` |
| `type` | always | See the next table |
| `amount` | always | Change of your cash: money you pay is negative |
| `isin` | trades, dividends | Identifies the security and finds its price |
| `quantity` | trades | Number of units, always positive |
| `name` | no | Name of the security |
| `currency` | no | Currency of `amount`; `EUR` if left out |
| `description` | no | Shown on the Actions page |

| Type | Use it for |
| --- | --- |
| `deposit` | Money to (positive) or from (negative) your bank |
| `buy`, `sell` | Trades, without costs |
| `transaction_costs`, `transaction_tax` | Costs of a trade |
| `service_fee`, `external_costs` | Other costs |
| `dividend`, `dividend_tax` | Gross dividend, and the tax withheld as a negative amount |
| `interest` | Received (positive) or paid (negative) |
| `corporate_sell`, `corporate_buy` | The old and the new units of a split or ISIN change: one line each, on the same date, with amount 0 |
| `other` | Anything else that changes your cash |

Decimals may have a point or a comma, without thousands separators. Columns are separated by
commas or, as Dutch Excel does, by semicolons. In Excel, save as **CSV UTF-8**. A mistake stops
the import with the line number and the reason.

## With code: a reader for the broker's own export

Add one file to `src/portfolio/brokers`, for example `bux.py`. It is found automatically, so
nothing else has to change. The folder in `data` is the broker's name in lower case.

```python
"""Reads BUX's transaction export."""

import csv
from datetime import date
from pathlib import Path

from portfolio.accounting.statement import Statement
from portfolio.brokers.base import StatementReader
from portfolio.models import Mutation, MutationType as T

_TYPES = {"Buy": T.BUY, "Sell": T.SELL, "Deposit": T.DEPOSIT, "Dividend": T.DIVIDEND}


class BuxReader(StatementReader):
    broker = "BUX"
    pattern = "*.csv"
    instructions = "In BUX, export all transactions as CSV"

    def read(self, paths: list[Path]) -> Statement:
        with paths[-1].open(encoding="utf-8-sig", newline="") as file:
            mutations = [self._mutation(row) for row in csv.DictReader(file)]
        return Statement(mutations, {self.broker: max(m.date for m in mutations)})

    def _mutation(self, row: dict[str, str]) -> Mutation:
        return Mutation(
            broker=self.broker,
            date=date.fromisoformat(row["Date"]),
            time="",
            description=row["Type"],
            type=_TYPES.get(row["Type"], T.OTHER),
            quantity=float(row["Quantity"] or 0),
            product=row["Name"],
            isin=row["ISIN"],
            amount=float(row["Amount"]),
            currency=row["Currency"],
        )
```

The column names above are invented; use those in the real export. What to watch for:

- `amount` is the change of your cash, so a purchase is negative. `quantity` is always positive.
- Give all lines of one order the same `order_id`: partial fills become one trade, and a
  currency conversion (`T.FX`) is used for its price in euros.
- Give a dividend and its corrections the same `event_id`, so that they become one payment.
- Fill in `balance` and `balance_currency` if the export has them. The Analysis page then reports
  a difference between the calculated and the reported cash.
- Raise a `ValueError` with a clear message for a wrong file. The dashboard shows it.
- Add a test in `tests/brokers` with invented transactions, never with your own.

`degiro.py` is an example for CSV, `saxo.py` for Excel.
