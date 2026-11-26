"""The web UI's Python glue (web/py/webapi.py): warm-up lengths shown next to in-sample
metrics, and the in/out-of-sample split carried by every run."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "web" / "py"), str(ROOT / "web" / "reference")]

import webapi  # noqa: E402

from tessera.core.events import Bar, Event  # noqa: E402
from tessera.runner.build import make_strategy  # noqa: E402
from tessera.strategy.base import Context  # noqa: E402

DAY = 86_400_000_000_000
# Series that trigger each strategy as soon as it is able to act.
RISING = [100.0 + i for i in range(400)]  # momentum / crossover go long at once
FALLING = [100.0 - 0.1 * i for i in range(400)]  # RSI = 0 -> buy at once
CASES = [
    ("ma_crossover", {"fast": 10, "slow": 50}, RISING),
    ("reversal", {}, FALLING),
    ("ts_momentum", {"lookback": 252}, RISING),
    ("rsi_reversion", {"period": 14}, FALLING),
    ("vol_target", {"window": 20}, RISING),
    ("buy_and_hold", {"target_frac": 0.1}, RISING),
]


@pytest.mark.parametrize("name,params,closes", CASES)
def test_warmup_bars_is_the_bar_of_the_first_possible_order(name, params, closes) -> None:
    strategy = make_strategy(name, params, 100_000.0)
    first = None
    for i, c in enumerate(closes):
        bar: Event = Bar(i * DAY, "X", c, c, c, c, 1.0)
        if strategy.on_event(bar, Context(bar.ts, 100_000.0, {"X": 0.0})):
            first = i
            break
    assert first == webapi.warmup_bars(name, params)


@pytest.mark.skipif(not (ROOT / "data" / "AAPL.csv").exists(), reason="data/ not installed")
def test_run_carries_default_split_and_first_order() -> None:
    webapi.DATA_DIR = str(ROOT / "data")
    ui = {
        "strategy": "ts_momentum",
        "symbol": "AAPL",
        "start": "2005-01-03",
        "end": "2024-12-31",
        "cash": 100_000.0,
        "cost_bps": 5.0,
        "params": {"lookback": 252},
    }
    r = webapi.run(ui)
    assert r["periods"]["split"] == {
        "start": "2005-01-03",
        "is_end": "2014-12-31",
        "oos_start": "2015-01-02",
        "end": "2024-12-31",
    }
    assert r["warmup_bars"] == 252 and r["first_order_bar"] >= 252
    total = (1 + r["periods"]["is"]["total_return"]) * (1 + r["periods"]["oos"]["total_return"])
    assert total - 1 == pytest.approx(r["metrics"]["total_return"])  # rebasing chains exactly
    fills = r["periods"]["is"]["n_trades"] + r["periods"]["oos"]["n_trades"]
    assert fills == r["metrics"]["n_trades"]
    # Exposure is a per-bar average, so the full run is the bar-weighted mix of the periods.
    # In-sample has no base row (rows = returns + 1); out-of-sample rows = its returns.
    p_is, p_oos = r["periods"]["is"], r["periods"]["oos"]
    n_is, n_oos = p_is["n_periods"] + 1, p_oos["n_periods"]
    mix = (n_is * p_is["avg_gross_exposure"] + n_oos * p_oos["avg_gross_exposure"]) / (n_is + n_oos)
    assert mix == pytest.approx(r["metrics"]["avg_gross_exposure"], rel=1e-12)
    assert p_is["avg_gross_exposure"] > 0 and p_oos["avg_gross_exposure"] > 0


@pytest.mark.skipif(not (ROOT / "data" / "AAPL.csv").exists(), reason="data/ not installed")
def test_periods_run_json_matches_the_run_and_summary_is_display_only() -> None:
    import json

    webapi.DATA_DIR = str(ROOT / "data")
    ui = {
        "strategy": "ma_crossover",
        "symbol": "AAPL",
        "start": "2005-01-03",
        "end": "2024-12-31",
        "cash": 100_000.0,
        "cost_bps": 5.0,
        "params": {"fast": 10, "slow": 50},
    }
    r = webapi.run(ui)
    split = {
        "start": "2005-01-03",
        "is_end": "2014-12-31",
        "oos_start": "2015-01-02",
        "end": "2024-12-31",
    }
    again = json.loads(webapi.periods_run_json(json.dumps(ui), json.dumps(split)))
    assert again["is"] == r["periods"]["is"] and again["oos"] == r["periods"]["oos"]
    eq = webapi.equity_summary(r)
    assert len(eq["t"]) == len(eq["e"]) == len(r["records"]["portfolio"]["ts"])
    assert (
        max(abs(a - b) for a, b in zip(eq["e"], r["records"]["portfolio"]["equity"], strict=True))
        <= 0.005
    )
    assert r["first_order_ts"] == str(r["records"]["order"]["ts"][0])
