"""Owns the time-series momentum example strategy (12-month trend, long/flat or long/short).

At each bar it compares today's close with the close `lookback` bars ago:
r = close_t / close_{t-lookback} - 1. Long if r > 0. Otherwise flat, or short if
`long_short=True` and r < 0 (r == 0 is always flat). It keeps its own rolling window of the
last `lookback + 1` closes and sends no orders until that window is full, so it is flat for the
first `lookback` bars.

Sizing is **fixed-fractional notional**, like `MaCrossover`: on entry it targets
`target_frac * initial_cash / close` shares (long, or the same notional short) and then holds
that share count without re-sizing until the signal changes. A long/short flip is one delta
order that closes the old side and opens the new one.

Default `lookback=252` (about 12 months of daily bars) is the standard horizon from Moskowitz,
Ooi & Pedersen (2012), fixed a priori and not tuned on this data (decision D49).
"""

from __future__ import annotations

from collections import deque

from tessera.core.events import Bar, Event
from tessera.strategy.base import Context, Order


class TsMomentum:
    """Long when the trailing `lookback` return is positive; flat (or short) otherwise."""

    def __init__(
        self,
        lookback: int = 252,
        long_short: bool = False,
        target_frac: float = 0.10,
        initial_cash: float = 100_000.0,
    ) -> None:
        if lookback < 1:
            raise ValueError(f"lookback must be >= 1, got {lookback}")
        self._notional = target_frac * initial_cash
        self._lookback = lookback
        self._long_short = long_short
        self._closes: deque[float] = deque(maxlen=lookback + 1)

    def on_event(self, event: Event, ctx: Context) -> list[Order]:
        if not isinstance(event, Bar):
            return []
        self._closes.append(event.close)
        if len(self._closes) <= self._lookback:
            return []  # warm-up: need close_{t-lookback}

        r = event.close / self._closes[0] - 1.0
        want = 1 if r > 0 else (-1 if self._long_short and r < 0 else 0)
        held = ctx.position(event.symbol)
        if want == 1 and held <= 0.0:
            return self._move(event.symbol, self._notional / event.close - held, "tsmom_long")
        if want == -1 and held >= 0.0:
            return self._move(event.symbol, -self._notional / event.close - held, "tsmom_short")
        if want == 0 and held != 0.0:
            return self._move(event.symbol, -held, "tsmom_flat")
        return []  # already on the wanted side: hold the share count

    @staticmethod
    def _move(symbol: str, delta: float, tag: str) -> list[Order]:
        if delta > 0.0:
            return [Order(symbol, +1, delta, "market", tag=tag)]
        if delta < 0.0:
            return [Order(symbol, -1, -delta, "market", tag=tag)]
        return []
