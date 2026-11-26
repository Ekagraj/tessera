"""NAIVE REFERENCE HARNESS, NOT TESSERA. CONTAINS LOOKAHEAD ON PURPOSE.

Owns the "unprotected" side of the Lookahead Lab: a vectorized pandas version of the
moving-average crossover that fills on the **same bar's close it computed the signal from**.
A decision that needs the close cannot also trade at that close, so this is same-bar
lookahead. Tessera has no mode like this; this file lives outside `tessera/` and is only
ever shown next to the real engine, clearly labeled.

To isolate the fill-timing difference, it reads the same bars (via `CsvBarSource`) and uses
the same sizing (target_frac x initial_cash / close, long or flat) and the same bps cost as
`MaCrossover` + `BpsCostModel`. It returns portfolio/fill frames shaped like engine records,
so metrics come from `tessera.metrics` like any other run.
"""

from __future__ import annotations

from pathlib import Path

import pandas as pd

from tessera.data.sources.csv_bars import CsvBarSource


def run_naive(
    csv_path: str | Path,
    symbol: str,
    start_ts: int,
    end_ts: int,
    fast: int,
    slow: int,
    cost_bps: float,
    initial_cash: float,
    target_frac: float = 0.10,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Return (portfolio, fills) frames for the naive same-bar-close crossover."""
    bars = list(CsvBarSource(csv_path, symbol, start_ts, end_ts).events())
    df = pd.DataFrame({"ts": [b.ts for b in bars], "close": [b.close for b in bars]})
    close = df["close"]
    long = (close.rolling(fast).mean() > close.rolling(slow).mean()).astype(bool)
    entry = long & ~long.shift(1, fill_value=False)
    qty = (target_frac * initial_cash / close).where(entry).ffill().where(long, 0.0)
    trade = qty.diff().fillna(qty)  # signed shares traded at this bar's close
    cost = trade.abs() * close * cost_bps * 1e-4
    cash = initial_cash - (trade * close).cumsum() - cost.cumsum()
    portfolio = pd.DataFrame({"ts": df["ts"], "equity": cash + qty * close})
    traded = trade != 0
    fills = pd.DataFrame(
        {
            "ts": df["ts"][traded],
            "price": close[traded],
            "qty": trade[traded].abs(),
            "cost": cost[traded],
        }
    ).reset_index(drop=True)
    return portfolio, fills
