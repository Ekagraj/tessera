"""The three added example strategies: time-series momentum, RSI mean-reversion and
volatility targeting. Hand-built bar sequences with hand-computed expectations; positions are
tracked as if each order filled, so the Context each strategy sees is realistic."""

from __future__ import annotations

import math
import statistics
from pathlib import Path

import pytest

from tessera.core.events import Bar, Event
from tessera.data.sources.csv_bars import to_epoch_ns
from tessera.runner.build import STRATEGIES, run_from_config
from tessera.runner.config import RunConfig
from tessera.runner.recorder import MemoryRecorder
from tessera.strategy.base import Context, Order, Strategy
from tessera.strategy.examples.rsi_reversion import RsiReversion
from tessera.strategy.examples.ts_momentum import TsMomentum
from tessera.strategy.examples.vol_target import VolTarget, sample_stdev

DAY = 86_400_000_000_000
NOTIONAL = 10_000.0  # target_frac 0.10 x initial_cash 100_000


def _play(strategy: object, closes: list[float]) -> list[list[Order]]:
    out: list[list[Order]] = []
    pos = 0.0
    for i, close in enumerate(closes):
        bar: Event = Bar(i * DAY, "AAPL", close, close, close, close, 1.0)
        orders = strategy.on_event(bar, Context(bar.ts, 100_000.0, {"AAPL": pos}))  # type: ignore[attr-defined]
        for o in orders:
            pos += o.side * o.qty
        out.append(orders)
    return out


# --- ts_momentum ----------------------------------------------------------------------


def test_ts_momentum_waits_for_lookback_then_goes_long_then_flat() -> None:
    steps = _play(TsMomentum(lookback=3), [10, 11, 12, 13, 9])
    assert steps[:3] == [[], [], []]  # flat for the first `lookback` bars
    (buy,) = steps[3]  # 13 / 10 - 1 > 0
    assert (buy.side, buy.qty) == (+1, pytest.approx(NOTIONAL / 13))
    (sell,) = steps[4]  # 9 / 11 - 1 < 0 -> flat
    assert (sell.side, sell.qty) == (-1, pytest.approx(NOTIONAL / 13))


def test_ts_momentum_long_only_never_shorts() -> None:
    steps = _play(TsMomentum(lookback=3), [10, 9, 8, 7, 6])
    assert all(o.side == +1 for step in steps for o in step)
    assert steps[3] == [] and steps[4] == []


def test_ts_momentum_long_short_shorts_then_flips_with_one_delta_order() -> None:
    steps = _play(TsMomentum(lookback=3, long_short=True), [10, 9, 8, 7, 11])
    (short,) = steps[3]  # 7 / 10 - 1 < 0 -> short the same notional
    assert (short.side, short.qty) == (-1, pytest.approx(NOTIONAL / 7))
    (flip,) = steps[4]  # 11 / 9 - 1 > 0 -> long: close the short and open the long
    assert (flip.side, flip.qty) == (+1, pytest.approx(NOTIONAL / 7 + NOTIONAL / 11))


# --- rsi_reversion ----------------------------------------------------------------------


def test_rsi_matches_hand_computed_wilder_values() -> None:
    s = RsiReversion(period=3, entry=40, exit=50)
    steps = _play(s, [10, 11, 10, 9])
    # changes +1, -1, -1 -> avg_gain 1/3, avg_loss 2/3 -> RS 0.5 -> RSI 100 - 100/1.5
    assert s._rsi == pytest.approx(100 - 100 / 1.5)  # 33.33 < 40 -> buy
    assert steps[:3] == [[], [], []]  # flat for the first `period` bars
    (buy,) = steps[3]
    assert (buy.side, buy.qty) == (+1, pytest.approx(NOTIONAL / 9))

    steps = _play_more(s, [10, 11, 10, 9], [8, 12])
    # 8 (-1): avg_gain (1/3*2 + 0)/3 = 2/9, avg_loss (2/3*2 + 1)/3 = 7/9 -> RSI 100 - 100/(9/7)
    # 12 (+4): avg_gain (2/9*2 + 4)/3 = 40/27, avg_loss (7/9*2)/3 = 14/27 -> RS 40/14
    assert steps[0] == []  # RSI 22.2 but already long: no second buy
    (sell,) = steps[1]
    assert s._rsi == pytest.approx(100 - 100 / (1 + 40 / 14))  # 74.07 > 50 -> exit
    assert (sell.side, sell.qty) == (-1, pytest.approx(NOTIONAL / 9))


def _play_more(s: RsiReversion, seen: list[float], more: list[float]) -> list[list[Order]]:
    # Continue the same strategy object, holding the position bought at 9 in the test above.
    pos = NOTIONAL / 9
    out: list[list[Order]] = []
    for j, close in enumerate(more):
        bar = Bar((len(seen) + j) * DAY, "AAPL", close, close, close, close, 1.0)
        orders = s.on_event(bar, Context(bar.ts, 100_000.0, {"AAPL": pos}))
        for o in orders:
            pos += o.side * o.qty
        out.append(orders)
    return out


def test_rsi_edge_cases() -> None:
    from tessera.strategy.examples.rsi_reversion import _rsi

    assert _rsi(1.0, 0.0) == 100.0
    assert _rsi(0.0, 0.0) == 50.0
    with pytest.raises(ValueError):
        RsiReversion(entry=60, exit=50)


# --- vol_target --------------------------------------------------------------------------


def test_sample_stdev_matches_the_standard_library() -> None:
    xs = [0.01, -0.02, 0.005, 0.0]
    assert sample_stdev(xs) == pytest.approx(statistics.stdev(xs))
    assert sample_stdev([0.3]) == 0.0


def test_vol_target_scales_the_sleeve_to_target_vol() -> None:
    closes = [100.0, 101.0, 99.0, 100.0]
    steps = _play(VolTarget(window=3), closes)
    assert steps[:3] == [[], [], []]  # flat for the first `window` bars
    rets = [math.log(b / a) for a, b in zip(closes, closes[1:], strict=False)]
    sigma = statistics.stdev(rets) * math.sqrt(252)
    w = min(1.0, 0.15 / sigma)
    assert 0 < w < 1  # this series is more volatile than 15%, so the sleeve is scaled down
    (buy,) = steps[3]
    assert (buy.side, buy.qty) == (+1, pytest.approx(w * NOTIONAL / 100.0))


def test_vol_target_band_suppresses_small_resizes() -> None:
    # Constant 1% daily growth -> zero stdev -> w = 1. Each later target is about 1% below the
    # held share count, inside the 10% band, so there is exactly one order.
    closes = [100.0 * 1.01**i for i in range(8)]
    orders = [o for step in _play(VolTarget(window=3), closes) for o in step]
    assert len(orders) == 1
    assert orders[0].qty == pytest.approx(NOTIONAL / closes[3])


# --- all three ---------------------------------------------------------------------------


@pytest.mark.parametrize("cls", [TsMomentum, RsiReversion, VolTarget])
def test_satisfies_strategy_protocol(cls: type) -> None:
    assert isinstance(cls(), Strategy)


def test_registered_for_the_cli_and_ui() -> None:
    for name in ("ts_momentum", "rsi_reversion", "vol_target"):
        assert name in STRATEGIES


DATA = Path(__file__).resolve().parents[1] / "data"


@pytest.mark.skipif(not (DATA / "AAPL.csv").exists(), reason="data/ not installed")
@pytest.mark.parametrize(
    "name,params",
    [
        ("ts_momentum", {}),
        ("ts_momentum", {"long_short": True}),
        ("rsi_reversion", {}),
        ("vol_target", {}),
    ],
)
def test_runs_on_real_data_without_rejects(name: str, params: dict) -> None:
    mem = MemoryRecorder()
    start, end = to_epoch_ns("2005-01-03"), to_epoch_ns("2024-12-31")
    run_from_config(
        RunConfig(name, ["AAPL"], start, end, str(DATA), 0, 100_000.0, params, cost_bps=5.0), mem
    )
    assert len(mem.records.get("fill", [])) > 0
    assert len(mem.records.get("reject", [])) == 0
