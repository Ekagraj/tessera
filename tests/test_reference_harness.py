"""The Lookahead Lab's naive reference harness (web/reference, deliberately not part of
tessera). Hand-checked fills for both lookahead modes, and a check that the same-close mode
trades the same signal as the real engine (only the fill timing differs)."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "web" / "reference"))

from naive_backtest import run_naive  # noqa: E402

from tessera.data.sources.csv_bars import to_epoch_ns  # noqa: E402
from tessera.runner.build import run_from_config  # noqa: E402
from tessera.runner.config import RunConfig  # noqa: E402
from tessera.runner.recorder import MemoryRecorder  # noqa: E402


def _csv(tmp_path: Path, closes: list[float]) -> Path:
    path = tmp_path / "X.csv"
    rows = [f"2020-01-{i + 2:02d},{c},{c},{c},{c},1000" for i, c in enumerate(closes)]
    path.write_text("Date,Open,High,Low,Close,Volume\n" + "\n".join(rows) + "\n")
    return path


def _fills(tmp_path: Path, mode: str) -> list[tuple[float, float]]:
    path = _csv(tmp_path, [10.0, 9.0, 11.0])
    _, fills = run_naive(path, "X", 0, 2**62, "reversal", {}, 0.0, 100_000.0, mode)
    return list(zip(fills["price"], fills["qty"], strict=True))


def test_reversal_same_close_trades_at_the_signal_bar_close(tmp_path: Path) -> None:
    # 9 < 10: long 10_000/9 at 9. 11 > 9: flip to short 10_000/11 at 11 (one delta order).
    (p1, q1), (p2, q2) = _fills(tmp_path, "same_close")
    assert (p1, q1) == (9.0, pytest.approx(10_000 / 9))
    assert (p2, q2) == (11.0, pytest.approx(10_000 / 9 + 10_000 / 11))


def test_reversal_tomorrow_close_uses_the_next_bar(tmp_path: Path) -> None:
    # Bar 0 already "knows" 9 < 10: long 10_000/10 at 10. Bar 1 knows 11 > 9: short at 9.
    # Bar 2 has no tomorrow: no signal, position kept.
    (p1, q1), (p2, q2) = _fills(tmp_path, "tomorrow_close")
    assert (p1, q1) == (10.0, pytest.approx(1_000.0))
    assert (p2, q2) == (9.0, pytest.approx(1_000.0 + 10_000 / 9))


@pytest.mark.skipif(not (ROOT / "data" / "AAPL.csv").exists(), reason="data/ not installed")
@pytest.mark.parametrize(
    "strategy,params", [("ma_crossover", {"fast": 10, "slow": 50}), ("reversal", {})]
)
def test_same_close_mode_trades_as_often_as_the_engine(strategy: str, params: dict) -> None:
    start, end = to_epoch_ns("2005-01-03"), to_epoch_ns("2024-12-31")
    mem = MemoryRecorder()
    config = RunConfig(
        strategy, ["AAPL"], start, end, str(ROOT / "data"), 0, 100_000.0, params, cost_bps=5.0
    )
    run_from_config(config, mem)
    _, fills = run_naive(
        ROOT / "data" / "AAPL.csv", "AAPL", start, end, strategy, params, 5.0, 100_000.0
    )
    # Same signal, so the same number of trades; the engine's final-bar order never fills.
    engine_fills = len(mem.records["fill"])
    assert len(fills) - engine_fills in (0, 1)
