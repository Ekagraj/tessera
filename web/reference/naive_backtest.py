"""NAIVE REFERENCE HARNESS, NOT TESSERA. CONTAINS LOOKAHEAD ON PURPOSE.

Owns the "unprotected" side of the Lookahead Lab: vectorized pandas versions of the two
example strategies that trade at bar t's **close**, in one of two modes:

  same_close      the signal uses bars up to and including t, and fills at t's close. The
                  decision needs that close, so it cannot also trade at it (same-bar lookahead).
  tomorrow_close  the signal uses bar t+1's close (one bar of future data) and fills at t's
                  close. On the last bar there is no tomorrow, so it is treated as no signal.

Tessera has no mode like this; this file lives outside `tessera/` and is only ever shown next
to the real engine, clearly labeled. To isolate the timing difference it reads the same bars
(via `CsvBarSource`), and mirrors the sizing of `MaCrossover` (long notional / close on entry,
held until exit) and `Reversal` (target +/- notional / close, ordered as a delta; a flat day
keeps the position), with the same bps cost as `BpsCostModel`. It returns portfolio/fill
frames shaped like engine records, so metrics come from `tessera.metrics`.

The run **stops at the first bar where equity reaches zero or below** ("wiped out"). Tessera's
1x leverage cap would reject the fills that take equity negative, so a harness that kept going
would differ from the engine in more than fill timing. Rows after that bar are dropped and the
wipe-out timestamp is reported.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, NamedTuple

import numpy as np
import pandas as pd

from tessera.data.sources.csv_bars import CsvBarSource

MODES = ("same_close", "tomorrow_close")


class NaiveRun(NamedTuple):
    portfolio: pd.DataFrame
    fills: pd.DataFrame
    wiped_out_ts: int | None  # first bar with equity <= 0, or None


def target_shares(
    strategy: str,
    close: pd.Series,
    sig: pd.Series,
    prev: pd.Series,
    notional: float,
    params: dict[str, Any],
) -> pd.Series:
    """Position (shares) held after trading at each bar's close. `sig` is the close the
    signal sees at each bar; `prev` is the close it compares against (reversal only)."""
    if strategy == "ma_crossover":
        fast, slow = int(params["fast"]), int(params["slow"])
        long = (sig.rolling(fast).mean() > sig.rolling(slow).mean()).astype(bool)
        entry = long & ~long.shift(1, fill_value=False)
        return (notional / close).where(entry).ffill().where(long, 0.0)
    if strategy == "reversal":
        move = np.sign(sig - prev)  # +1 up day -> short, -1 down day -> long
        raw = (-move * notional / close).where(move.notna() & (move != 0))
        return raw.ffill().fillna(0.0)  # a flat day (or no signal) keeps the position
    raise ValueError(f"naive harness has no version of {strategy!r}")


def run_naive(
    csv_path: str | Path,
    symbol: str,
    start_ts: int,
    end_ts: int,
    strategy: str,
    params: dict[str, Any],
    cost_bps: float,
    initial_cash: float,
    mode: str = "same_close",
) -> NaiveRun:
    """Run the naive harness in the given mode; stops at a wipe-out (equity <= 0)."""
    if mode not in MODES:
        raise ValueError(f"mode must be one of {MODES}")
    bars = list(CsvBarSource(csv_path, symbol, start_ts, end_ts).events())
    df = pd.DataFrame({"ts": [b.ts for b in bars], "close": [b.close for b in bars]})
    close = df["close"]
    if mode == "same_close":  # bar t sees close t (and compares it with close t-1)
        sig, prev = close, close.shift(1)
    else:  # bar t sees close t+1 (and compares it with close t)
        sig, prev = close.shift(-1), close
    notional = float(params.get("target_frac", 0.10)) * initial_cash
    qty = target_shares(strategy, close, sig, prev, notional, params)
    trade = qty.diff().fillna(qty)  # signed shares traded at this bar's close
    cost = trade.abs() * close * cost_bps * 1e-4
    cash = initial_cash - (trade * close).cumsum() - cost.cumsum()
    portfolio = pd.DataFrame({"ts": df["ts"], "equity": cash + qty * close})
    wiped = portfolio.index[portfolio["equity"] <= 0]
    wiped_out_ts = None
    if len(wiped):
        end = wiped[0]  # keep the wipe-out bar itself, drop everything after it
        wiped_out_ts = int(portfolio["ts"].iloc[end])
        portfolio, trade, close, cost = (x.iloc[: end + 1] for x in (portfolio, trade, close, cost))
        df = df.iloc[: end + 1]
    traded = trade != 0
    fills = pd.DataFrame(
        {
            "ts": df["ts"][traded],
            "price": close[traded],
            "qty": trade[traded].abs(),
            "cost": cost[traded],
        }
    ).reset_index(drop=True)
    return NaiveRun(portfolio, fills, wiped_out_ts)
