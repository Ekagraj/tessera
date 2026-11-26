"""Owns turning a RunConfig into a live run: the strategy registry and `run_from_config`.

Split out of `cli.py` so it imports nothing beyond the engine, pandas and the standard
library: no typer, no pyarrow. That keeps it importable in a browser (Pyodide), where the
web UI calls `run_from_config` directly. `cli.py` and `manifest.verify` call the same
function, so a CLI run, a replay and a browser run all build identically.
"""

from __future__ import annotations

import inspect
from pathlib import Path
from typing import Any

from tessera.core.engine import Recorder, run
from tessera.core.queue import merge
from tessera.data.sources.csv_bars import CsvBarSource
from tessera.execution.costs import BpsCostModel
from tessera.execution.naive import NaiveFillModel
from tessera.portfolio.book import Book
from tessera.runner.config import RunConfig
from tessera.strategy.examples.buy_and_hold import BuyAndHold
from tessera.strategy.examples.ma_crossover import MaCrossover
from tessera.strategy.examples.reversal import Reversal
from tessera.strategy.examples.rsi_reversion import RsiReversion
from tessera.strategy.examples.ts_momentum import TsMomentum
from tessera.strategy.examples.vol_target import VolTarget

# Name -> strategy class. New strategies register here.
STRATEGIES: dict[str, Any] = {
    "buy_and_hold": BuyAndHold,
    "ma_crossover": MaCrossover,
    "reversal": Reversal,
    "rsi_reversion": RsiReversion,
    "ts_momentum": TsMomentum,
    "vol_target": VolTarget,
}

# Params a strategy must be given explicitly. BuyAndHold's class default (target_frac=1.0)
# gets its entry fill rejected by the 1x leverage cap on a gap-up open, so a benchmark run
# must always state its exposure.
REQUIRED_PARAMS: dict[str, tuple[str, ...]] = {"buy_and_hold": ("target_frac",)}


def make_strategy(name: str, params: dict[str, Any], initial_cash: float) -> Any:
    """Build the named strategy. Raises ValueError for an unknown name or missing param."""
    if name not in STRATEGIES:
        raise ValueError(f"unknown strategy '{name}'; choose from {sorted(STRATEGIES)}")
    missing = [p for p in REQUIRED_PARAMS.get(name, ()) if p not in params]
    if missing:
        raise ValueError(f"strategy '{name}' requires explicit params: {missing}")
    cls = STRATEGIES[name]
    kwargs = dict(params)
    # Inject starting capital so fractional-notional sizing scales with the account. It is a
    # static config value (not market data), so this is not look-ahead. Only passed if the
    # strategy accepts it, so a strategy that sizes some other way is unaffected.
    if "initial_cash" in inspect.signature(cls).parameters:
        kwargs.setdefault("initial_cash", initial_cash)
    return cls(**kwargs)


def run_from_config(config: RunConfig, recorder: Recorder, strategy: Any = None) -> None:
    """Execute a run described entirely by `config`, emitting to `recorder`.

    This is the reproducible core the CLI, `manifest.verify` and the browser all call.
    `strategy`, if given, replaces the one built from the config. It exists so a wrapper
    (the probe) can sit around the configured strategy; it must behave identically to it.
    """
    if strategy is None:
        strategy = make_strategy(config.strategy, config.params, config.initial_cash)
    sources = [
        CsvBarSource(
            Path(config.data_source) / f"{symbol}.csv", symbol, config.start_ts, config.end_ts
        ).events()
        for symbol in config.symbols
    ]
    fill_model = NaiveFillModel(BpsCostModel(config.cost_bps), latency_ns=config.latency_ns)
    run(merge(sources), strategy, fill_model, Book(config.initial_cash), recorder)
