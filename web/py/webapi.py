"""Owns the web UI's Python entry points: run a config, hash and shape its records for JS,
and run the integrity checks and the Lookahead Lab.

The same file runs natively (the export script that produces first-paint data) and inside
Pyodide (live runs), so both sides build runs, metrics and record hashes with identical code.
Everything returned is JSON text: timestamps are strings (int ns exceed JS's 2^53), and
non-finite floats become null.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

from tessera.data.sources.csv_bars import CsvBarSource, to_epoch_ns
from tessera.metrics.returns import (
    accounting_residual,
    avg_gross_exposure,
    metrics_from_frames,
    monthly_returns,
    period_metrics,
)
from tessera.runner.build import make_strategy, run_from_config
from tessera.runner.config import RunConfig
from tessera.runner.probe import ProbedStrategy
from tessera.runner.record_hash import CANONICAL_KINDS, record_hash
from tessera.runner.recorder import MemoryRecorder

DATA_DIR = "data"  # set to "/data" inside Pyodide
DEFAULT_SPLIT = {"is_end": "2014-12-31", "oos_start": "2015-01-02"}


def warmup_bars(strategy: str, params: dict[str, Any]) -> int:
    """Bars at the start of a run on which the strategy cannot yet send an order (it is flat).

    Read off each strategy's own state requirements; tests/test_webapi.py checks every value
    against the bar of the first possible order on a series that triggers immediately.
    """
    if strategy == "ma_crossover":
        return int(params["slow"]) - 1
    if strategy == "reversal":
        return 1
    if strategy == "ts_momentum":
        return int(params.get("lookback", 252))
    if strategy == "rsi_reversion":
        return int(params.get("period", 14))
    if strategy == "vol_target":
        return int(params.get("window", 20))
    return 0  # buy_and_hold orders on its first bar


def marks(config: RunConfig) -> Any:
    """The run's input bars as (ts, symbol, close): the marks for exposure."""
    import pandas as pd

    rows = [
        {"ts": b.ts, "symbol": s, "close": b.close}
        for s in config.symbols
        for b in CsvBarSource(
            Path(config.data_source) / f"{s}.csv", s, config.start_ts, config.end_ts
        ).events()
    ]
    return pd.DataFrame(rows, columns=["ts", "symbol", "close"])


def periods(
    portfolio: Any,
    fills: Any,
    bars: Any,
    start: str,
    is_end: str,
    oos_start: str,
    end: str,
) -> dict[str, Any]:
    """In-sample and out-of-sample metrics of one run, split at the boundary dates, each with
    its time-averaged gross exposure."""
    out: dict[str, Any] = {
        "split": {"start": start, "is_end": is_end, "oos_start": oos_start, "end": end}
    }
    for name, a, b in (("is", start, is_end), ("oos", oos_start, end)):
        lo, hi = to_epoch_ns(a), to_epoch_ns(b)
        m = period_metrics(portfolio, fills, lo, hi)
        m["avg_gross_exposure"] = avg_gross_exposure(portfolio, fills, bars, lo, hi)
        out[name] = _clean(m)
    return out


def _clean(metrics: dict[str, Any]) -> dict[str, Any]:
    return {k: _num(float(v)) for k, v in metrics.items()}


_last_probe: ProbedStrategy | None = None


def _num(v: Any) -> Any:
    if isinstance(v, float) and not math.isfinite(v):
        return None
    return v


def _dumps(obj: Any) -> str:
    return json.dumps(obj, allow_nan=False, separators=(",", ":"))


def columns(rows: list[dict[str, Any]]) -> dict[str, list[Any]]:
    """Row dicts -> column lists; `ts` as strings, non-finite floats as null."""
    keys: list[str] = []
    for row in rows:
        keys.extend(k for k in row if k not in keys)
    return {k: [str(r.get(k)) if k == "ts" else _num(r.get(k)) for r in rows] for k in keys}


def to_config(ui: dict[str, Any]) -> RunConfig:
    """UI config (dates as YYYY-MM-DD) -> RunConfig."""
    return RunConfig(
        strategy=ui["strategy"],
        symbols=[ui["symbol"]],
        start_ts=to_epoch_ns(ui["start"]),
        end_ts=to_epoch_ns(ui["end"]),
        data_source=DATA_DIR,
        seed=int(ui.get("seed", 0)),
        initial_cash=float(ui["cash"]),
        params=dict(ui.get("params", {})),
        cost_bps=float(ui["cost_bps"]),
    )


def run(ui: dict[str, Any], probe: bool = False) -> dict[str, Any]:
    """Run one config; return hash, metrics, record counts and columnar records."""
    global _last_probe
    config = to_config(ui)
    mem = MemoryRecorder()
    strategy = None
    if probe:
        inner = make_strategy(config.strategy, config.params, config.initial_cash)
        strategy = _last_probe = ProbedStrategy(inner)
    run_from_config(config, mem, strategy=strategy)
    portfolio, fills = mem.frame("portfolio"), mem.frame("fill")
    bars = marks(config)
    metrics = metrics_from_frames(portfolio, fills)
    metrics["avg_gross_exposure"] = avg_gross_exposure(portfolio, fills, bars)
    counts = {k: len(mem.records.get(k, [])) for k in CANONICAL_KINDS}
    split = {**DEFAULT_SPLIT, **ui.get("split", {})}
    bar_of = {r["ts"]: i for i, r in enumerate(mem.records.get("portfolio", []))}
    orders = mem.records.get("order", [])
    return {
        "config": ui,
        "record_hash": record_hash(mem.records),
        "metrics": {k: _num(float(v)) for k, v in metrics.items()},
        "record_counts": counts,
        "records": {k: columns(mem.records.get(k, [])) for k in CANONICAL_KINDS},
        "monthly": columns(monthly_returns(mem.frame("portfolio")).to_dict("records")),
        "n_snapshots": len(_last_probe.snapshots) if probe and _last_probe else 0,
        "warmup_bars": warmup_bars(config.strategy, config.params),
        "first_order_bar": bar_of[orders[0]["ts"]] if orders else None,
        "first_order_ts": str(orders[0]["ts"]) if orders else None,
        "periods": periods(
            portfolio, fills, bars, ui["start"], split["is_end"], split["oos_start"], ui["end"]
        ),
    }


def sweep_json(ui_json: str, bench_json: str, levels_json: str) -> str:
    """Run the strategy and its benchmark at each tested cost level. Returns, per level, both
    metric sets and the strategy's equity (for the fan); nothing is interpolated."""
    ui, bench = json.loads(ui_json), json.loads(bench_json)
    out = []
    for bps in json.loads(levels_json):
        s = run({**ui, "cost_bps": bps})
        b = run({**bench, "cost_bps": bps})
        out.append(
            {
                "bps": bps,
                "metrics": s["metrics"],
                "bench_metrics": b["metrics"],
                "bench_rejects": b["record_counts"]["reject"],
                "ts": s["records"]["portfolio"]["ts"],
                "equity": s["records"]["portfolio"]["equity"],
            }
        )
    return _dumps(out)


def run_json(ui_json: str, probe: bool = False) -> str:
    return _dumps(run(json.loads(ui_json), probe))


def snapshot_json(i: int) -> str:
    """What the strategy knew at event i of the last probed run."""
    if _last_probe is None:
        raise RuntimeError("no probed run yet")
    s = _last_probe.snapshots[i]
    ev = s["event"]
    event = {
        k: _num(getattr(ev, k))
        for k in ("open", "high", "low", "close", "volume")
        if hasattr(ev, k)
    }
    state = {
        k: [_num(x) for x in v] if isinstance(v, list) else _num(v) for k, v in s["state"].items()
    }
    orders = [
        {"symbol": o.symbol, "side": o.side, "qty": _num(o.qty), "type": o.type, "tag": o.tag}
        for o in s["orders"]
    ]
    return _dumps(
        {
            "i": i,
            "ts": str(s["ts"]),
            "event": {"symbol": ev.symbol, **event},
            "ctx": {
                "ts": str(s["ctx"]["ts"]),
                "cash": _num(s["ctx"]["cash"]),
                "positions": s["ctx"]["positions"],
            },
            "state": state,
            "orders": orders,
        }
    )


def periods_run_json(ui_json: str, split_json: str) -> str:
    """In/out-of-sample metrics at a custom split: re-runs the config (deterministic, and
    parity-checked against the native export) and returns only the periods, so the caller never
    needs to download the full records."""
    ui, s = json.loads(ui_json), json.loads(split_json)
    config = to_config(ui)
    mem = MemoryRecorder()
    run_from_config(config, mem)
    bars = marks(config)
    split = (s["start"], s["is_end"], s["oos_start"], s["end"])
    return _dumps(periods(mem.frame("portfolio"), mem.frame("fill"), bars, *split))


def equity_summary(result: dict[str, Any]) -> dict[str, Any]:
    """The compact series Compare draws: epoch seconds and equity rounded to cents.

    Display only: every metric is computed from the exact records, never from this series.
    """
    pf = result["records"]["portfolio"]
    return {
        "t": [int(ts) // 1_000_000_000 for ts in pf["ts"]],
        "e": [None if e is None else round(e, 2) for e in pf["equity"]],
    }


def accounting_json(portfolio_json: str, initial_cash: float) -> str:
    """Accounting check on portfolio records: max |realized + unrealized - (equity - cash0)|."""
    import pandas as pd

    cols = json.loads(portfolio_json)
    frame = pd.DataFrame(cols)
    frame["ts"] = frame["ts"].map(int)
    resid = accounting_residual(frame, initial_cash).abs()
    tolerance = 1e-6 * initial_cash
    worst = int(resid.to_numpy().argmax()) if len(resid) else -1
    return _dumps(
        {
            "n": len(resid),
            "max_abs": _num(float(resid.max())) if len(resid) else None,
            "at_ts": str(resid.index[worst]) if worst >= 0 else None,
            "tolerance": tolerance,
            "tolerance_text": "1e-6 x initial_cash",
            "pass": bool(len(resid) and float(resid.max()) <= tolerance),
        }
    )


def cheat_json(ui_json: str) -> str:
    """Run the cheating strategy through the real engine and report what actually happened."""
    from cheat import CheatByPeekingFuture

    config = to_config(json.loads(ui_json))
    try:
        run_from_config(config, MemoryRecorder(), strategy=CheatByPeekingFuture())
    except AttributeError as exc:
        return _dumps({"raised": True, "type": type(exc).__name__, "message": str(exc)})
    except Exception as exc:  # anything else is not the expected structural refusal
        return _dumps({"raised": False, "type": type(exc).__name__, "message": str(exc)})
    return _dumps({"raised": False, "type": None, "message": "completed without raising"})


def naive_json(ui_json: str, mode: str = "same_close") -> str:
    """Run the naive reference harness (lookahead on purpose) on the same config."""
    from naive_backtest import run_naive

    ui = json.loads(ui_json)
    config = to_config(ui)
    portfolio, fills, wiped_out_ts = run_naive(
        Path(DATA_DIR) / f"{ui['symbol']}.csv",
        ui["symbol"],
        config.start_ts,
        config.end_ts,
        config.strategy,
        config.params,
        config.cost_bps,
        config.initial_cash,
        mode,
    )
    metrics = metrics_from_frames(portfolio, fills)
    return _dumps(
        {
            "mode": mode,
            "wiped_out_ts": None if wiped_out_ts is None else str(wiped_out_ts),
            "metrics": {k: _num(float(v)) for k, v in metrics.items()},
            "portfolio": columns(portfolio.to_dict("records")),
        }
    )
