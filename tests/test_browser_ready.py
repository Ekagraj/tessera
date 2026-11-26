"""The browser path: build without typer/pyarrow, in-memory records, record hash, probe.

These guard the pieces the web UI runs inside Pyodide. The load-bearing one is
`test_runs_with_typer_and_pyarrow_blocked`: it reproduces Pyodide's condition (neither module
importable) in a subprocess and runs a full backtest plus metrics.
"""

from __future__ import annotations

import hashlib
import subprocess
import sys
from pathlib import Path

import pandas as pd
import pytest
from typer.testing import CliRunner

from tessera.data.sources.csv_bars import to_epoch_ns
from tessera.metrics.returns import (
    accounting_residual,
    avg_gross_exposure,
    compute_metrics,
    metrics_from_frames,
    monthly_returns,
    period_metrics,
)
from tessera.runner.build import make_strategy, run_from_config
from tessera.runner.cli import app
from tessera.runner.config import RunConfig
from tessera.runner.probe import ProbedStrategy
from tessera.runner.record_hash import record_hash, serialize
from tessera.runner.recorder import MemoryRecorder, MultiRecorder, ParquetRecorder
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


# --- MemoryRecorder + metrics_from_frames -------------------------------------------


@needs_data
def test_memory_records_give_identical_metrics_to_parquet(tmp_path: Path) -> None:
    mem, pq = MemoryRecorder(), ParquetRecorder(tmp_path / "run")
    run_from_config(_config(), MultiRecorder(mem, pq))
    pq.close()
    from_disk = compute_metrics(tmp_path / "run")
    from_mem = metrics_from_frames(mem.frame("portfolio"), mem.frame("fill"))
    assert from_mem.keys() == from_disk.keys()
    for key in from_disk:  # bit-identical, NaN-aware
        assert float(from_mem[key]).hex() == float(from_disk[key]).hex(), key


@needs_data
def test_total_costs_is_the_sum_of_fill_costs() -> None:
    mem = MemoryRecorder()
    run_from_config(_config(), mem)
    fills = mem.records["fill"]
    m = metrics_from_frames(mem.frame("portfolio"), mem.frame("fill"))
    assert m["total_costs"] == pytest.approx(sum(f["cost"] for f in fills))
    assert m["total_costs"] > 0  # 5 bps on a run that trades


@needs_data
def test_accounting_residual_is_tiny_on_a_real_run() -> None:
    mem = MemoryRecorder()
    run_from_config(_config(), mem)
    resid = accounting_residual(mem.frame("portfolio"), 100_000.0)
    assert len(resid) > 0
    assert resid.abs().max() <= 1e-6 * 100_000.0


# --- record_hash --------------------------------------------------------------------


def test_record_hash_canonical_serialization_matches_spec() -> None:
    records = {"fill": [{"ts": 1, "price": 1.5, "tag": "x", "limit_price": None, "ok": True}]}
    expected = (
        "#fill\n"
        '{"limit_price":null,"ok":true,"price":"0x1.8000000000000p+0","tag":"x","ts":1}\n'
        "#order\n#portfolio\n#reject\n"
    )
    assert serialize(records) == expected
    assert record_hash(records) == hashlib.sha256(expected.encode("utf-8")).hexdigest()


def test_record_hash_distinguishes_int_from_float_and_rejects_unknown_types() -> None:
    assert record_hash({"portfolio": [{"x": 0}]}) != record_hash({"portfolio": [{"x": 0.0}]})
    with pytest.raises(TypeError):
        record_hash({"fill": [{"x": object()}]})


# --- probe --------------------------------------------------------------------------


@needs_data
def test_probe_does_not_change_records() -> None:
    plain, probed_rec = MemoryRecorder(), MemoryRecorder()
    run_from_config(_config(), plain)
    probe = ProbedStrategy(make_strategy("ma_crossover", {"fast": 10, "slow": 50}, 100_000.0))
    run_from_config(_config(), probed_rec, strategy=probe)
    assert record_hash(probed_rec.records) == record_hash(plain.records)
    assert len(probe.snapshots) == len(plain.records["portfolio"])  # one per event
    assert sum(len(s["orders"]) for s in probe.snapshots) == len(plain.records["order"])


@needs_data
def test_probe_snapshots_are_copies_not_references() -> None:
    inner = make_strategy("ma_crossover", {"fast": 10, "slow": 50}, 100_000.0)
    probe = ProbedStrategy(inner)
    run_from_config(_config(), MemoryRecorder(), strategy=probe)
    snap = probe.snapshots[60]
    before = list(snap["state"]["_slow"])
    assert isinstance(snap["state"]["_slow"], list)
    assert before != list(inner._slow)  # the live buffer moved on; the snapshot did not
    inner._slow.clear()
    assert snap["state"]["_slow"] == before


# --- the Pyodide condition ----------------------------------------------------------

_BLOCKED_SCRIPT = """
import sys
sys.modules["pyarrow"] = None
sys.modules["typer"] = None
from tessera.data.sources.csv_bars import to_epoch_ns
from tessera.metrics.returns import metrics_from_frames
from tessera.runner.build import run_from_config
from tessera.runner.config import RunConfig
from tessera.runner.probe import ProbedStrategy
from tessera.runner.record_hash import record_hash
from tessera.runner.recorder import MemoryRecorder
cfg = RunConfig(strategy="ma_crossover", symbols=["AAPL"], start_ts=to_epoch_ns("2005-01-03"),
                end_ts=to_epoch_ns("2024-12-31"), data_source=sys.argv[1], seed=0,
                initial_cash=100_000.0, params={"fast": 10, "slow": 50}, cost_bps=5.0)
mem = MemoryRecorder()
run_from_config(cfg, mem)
m = metrics_from_frames(mem.frame("portfolio"), mem.frame("fill"))
assert m["n_trades"] > 0 and m["n_periods"] > 0, m
print(record_hash(mem.records))
"""


@needs_data
def test_runs_with_typer_and_pyarrow_blocked() -> None:
    result = subprocess.run(
        [sys.executable, "-c", _BLOCKED_SCRIPT, str(DATA)],
        capture_output=True,
        text=True,
        cwd=REPO,
    )
    assert result.returncode == 0, result.stderr
    assert len(result.stdout.strip()) == 64


def test_monthly_returns_hand_computed() -> None:
    # Jan: 100 -> 110 (+10%); Feb: 110 -> 99 (-10%); Mar: 99 -> 99 (0%).
    def ts(d: str) -> int:
        return to_epoch_ns(d)

    portfolio = pd.DataFrame(
        {
            "ts": [ts("2020-01-30"), ts("2020-01-31"), ts("2020-02-28"), ts("2020-03-31")],
            "equity": [100.0, 110.0, 99.0, 99.0],
        }
    )
    m = monthly_returns(portfolio)
    assert list(zip(m["year"], m["month"], strict=True)) == [(2020, 1), (2020, 2), (2020, 3)]
    assert m["ret"].tolist() == pytest.approx([0.10, -0.10, 0.0])


def test_period_metrics_rebase_at_the_boundary_and_split_fills() -> None:
    days = [to_epoch_ns(d) for d in ("2020-01-02", "2020-01-03", "2020-01-06", "2020-01-07")]
    portfolio = pd.DataFrame({"ts": days, "equity": [100.0, 110.0, 121.0, 133.1]})
    fills = pd.DataFrame(
        {"ts": [days[0], days[2]], "price": [10.0, 20.0], "qty": [1.0, 1.0], "cost": [1.0, 2.0]}
    )
    is_m = period_metrics(portfolio, fills, days[0], days[1])
    oos = period_metrics(portfolio, fills, days[2], days[3])
    assert is_m["total_return"] == pytest.approx(0.10)  # 110 / 100 - 1
    assert oos["total_return"] == pytest.approx(133.1 / 110 - 1)  # rebased at 110, not 121
    assert oos["n_periods"] == 2.0  # 110 -> 121 -> 133.1
    assert (is_m["n_trades"], is_m["total_costs"]) == (1.0, 1.0)
    assert (oos["n_trades"], oos["total_costs"]) == (1.0, 2.0)


def test_avg_gross_exposure_hand_computed() -> None:
    days = [to_epoch_ns(d) for d in ("2020-01-02", "2020-01-03", "2020-01-06", "2020-01-07")]
    portfolio = pd.DataFrame({"ts": days, "equity": [100.0, 100.0, 110.0, 105.0]})
    fills = pd.DataFrame(
        {"ts": [days[1], days[3]], "symbol": ["X", "X"], "side": [1, -1], "qty": [1.0, 1.0]}
    )
    marks = pd.DataFrame({"ts": days, "symbol": ["X"] * 4, "close": [10.0, 10.0, 20.0, 15.0]})
    # flat, then 1 share: 10/100 and 20/110, then flat again
    assert avg_gross_exposure(portfolio, fills, marks) == pytest.approx((0.1 + 20 / 110) / 4)
    assert avg_gross_exposure(portfolio, fills, marks, days[2], days[3]) == pytest.approx(
        (20 / 110) / 2
    )
    no_fills = pd.DataFrame(columns=["ts", "symbol", "side", "qty"])
    assert avg_gross_exposure(portfolio, no_fills, marks) == 0.0


@needs_data
@pytest.mark.parametrize(
    "name,params", [("ma_crossover", {"fast": 10, "slow": 50}), ("vol_target", {})]
)
def test_avg_gross_exposure_matches_equity_minus_cash_for_long_only_runs(
    name: str, params: dict
) -> None:
    from tessera.data.sources.csv_bars import CsvBarSource

    mem = MemoryRecorder()
    cfg = _config(name, **params) if params else _config(name, window=20)
    run_from_config(cfg, mem)
    pf, fills = mem.frame("portfolio"), mem.frame("fill")
    bars = CsvBarSource(DATA / "AAPL.csv", "AAPL", cfg.start_ts, cfg.end_ts).events()
    marks = pd.DataFrame([{"ts": b.ts, "symbol": "AAPL", "close": b.close} for b in bars])
    independent = ((pf["equity"] - pf["cash"]) / pf["equity"]).mean()  # long-only: MV = E - cash
    assert avg_gross_exposure(pf, fills, marks) == pytest.approx(independent, rel=1e-9)
    assert avg_gross_exposure(pf, fills, marks) > 0
