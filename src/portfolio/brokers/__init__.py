"""One module per broker. Every StatementReader in this folder is used automatically."""

from importlib import import_module
from pkgutil import iter_modules

from portfolio.brokers.base import StatementReader

for _module in iter_modules(__path__):
    import_module(f"{__name__}.{_module.name}")

READERS = tuple(reader() for reader in StatementReader.__subclasses__())
