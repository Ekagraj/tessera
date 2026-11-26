"""The browser path: build without typer/pyarrow, in-memory records, record hash, probe.

These guard the pieces the web UI runs inside Pyodide. The load-bearing one is
`test_runs_with_typer_and_pyarrow_blocked`: it reproduces Pyodide's condition (neither module
importable) in a subprocess and runs a full backtest plus metrics.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from typer.testing import CliRunner

from tessera.data.sources.csv_bars import to_epoch_ns
from tessera.runner.build import make_strategy
from tessera.runner.cli import app
from tessera.runner.config import RunConfig
from tessera.strategy.examples.buy_and_hold import BuyAndHold

REPO = Path(__file__).resolve().parents[1]
DATA = REPO / "data"
needs_data = pytest.mark.skipif(not (DATA / "AAPL.csv").exists(), reason="data/ not installed")


def _config(strategy: str = "ma_crossover", **params: object) -> RunConfig:
    return RunConfig(
        strategy=strategy,
        symbols=["AAPL"],
        start_ts=to_epoch_ns("2005-01-03"),
        end_ts=to_epoch_ns("2006-12-29"),
        data_source=str(DATA),
        seed=0,
        initial_cash=100_000.0,
        params=params or {"fast": 10, "slow": 50},
        cost_bps=5.0,
    )


# --- build.py ---------------------------------------------------------------------


def test_buy_and_hold_is_registered_and_requires_explicit_target_frac() -> None:
    assert isinstance(make_strategy("buy_and_hold", {"target_frac": 0.10}, 100_000.0), BuyAndHold)
    with pytest.raises(ValueError, match="target_frac"):
        make_strategy("buy_and_hold", {}, 100_000.0)


def test_unknown_strategy_raises_value_error() -> None:
    with pytest.raises(ValueError, match="unknown strategy"):
        make_strategy("nope", {}, 100_000.0)


def test_cli_rejects_bad_strategy_before_creating_a_run_dir(tmp_path: Path) -> None:
    result = CliRunner().invoke(app, ["run", "--strategy", "buy_and_hold", "--out", str(tmp_path)])
    assert result.exit_code != 0
    assert not any(tmp_path.iterdir())
